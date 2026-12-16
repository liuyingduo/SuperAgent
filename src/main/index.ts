import { app, BrowserWindow, ipcMain, nativeTheme, session, shell, systemPreferences } from 'electron'
import { existsSync, mkdirSync } from 'fs'
import { isAbsolute, join } from 'path'
import { Store } from './store'
import { Orchestrator } from './orchestrator'
import { chatStream, testChat } from './llm'
import { asr, tts, ttsStream, testDashscope } from './voice'
import { installCoder, openAuthTerminal, testCoder } from './coders'
import { Gateway } from './gateway'
import type { ChannelConfig, ChannelId, ChatEvent, CoderId, ProjectStatus, Settings, TaskStatus } from '../shared/types'

let win: BrowserWindow | null = null
let store: Store
let orch: Orchestrator
let gateway: Gateway | null = null

const send = (channel: string, payload: unknown): void => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    backgroundColor: '#050505',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 20, y: 20 },
    title: '玄枢',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      backgroundThrottling: false
    }
  })
  win.once('ready-to-show', () => win?.show())
  // 调试：XS_CAPTURE=/path/to.png 时截取窗口后退出
  const capture = process.env['XS_CAPTURE']
  if (capture) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const img = await win!.webContents.capturePage()
        require('fs').writeFileSync(capture, img.toPNG())
        app.quit()
      }, 4000)
    })
  }
  // 调试：XS_TTSPROBE=1 时在界面进程里测试流式合成的接收与播放
  if (process.env['XS_TTSPROBE']) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const r = await win!.webContents.executeJavaScript(`new Promise((resolve) => {
          const t0 = performance.now(); let first = 0, n = 0, bytes = 0, odd = 0
          const ctx = new AudioContext(); let at = ctx.currentTime + 0.05
          const off = window.api.onTtsChunk((c) => {
            if (c.reqId !== 'probe') return
            if (c.bytes) {
              n++; bytes += c.bytes.length; if (c.bytes.length % 2) odd++
              if (!first) first = Math.round(performance.now() - t0)
              const v = new DataView(c.bytes.buffer, c.bytes.byteOffset, c.bytes.length)
              const f = new Float32Array(c.bytes.length >> 1)
              for (let i = 0; i < f.length; i++) f[i] = v.getInt16(i * 2, true) / 32768
              const b = ctx.createBuffer(1, f.length, 24000); b.copyToChannel(f, 0)
              const src = ctx.createBufferSource(); src.buffer = b; src.connect(ctx.destination); src.start(at); at += b.duration
            }
            if (c.done) { off(); resolve({ first, n, bytes, odd, seconds: +(bytes / 48000).toFixed(2), total: Math.round(performance.now() - t0), error: c.error || null, ctx: ctx.state }) }
          })
          window.api.ttsStream('probe', '你好，我是玄枢。现在试一下流式语音合成，听起来是不是更快了？')
        })`)
        console.log('[ttsprobe]', JSON.stringify(r))
        app.quit()
      }, 1500)
    })
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env['ELECTRON_RENDERER_URL']) void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark'
  const selftest = process.env['XS_SELFTEST']
  if (selftest || process.env['XS_TTSPROBE']) prepareSelftest()
  store = new Store()
  orch = new Orchestrator(store, (e: ChatEvent) => {
    send('chat', e)
    if (selftest && (e.type === 'tool' || e.type === 'note' || e.type === 'error')) console.log('[chat]', JSON.stringify(e))
  })
  if (selftest) {
    void runSelftest(selftest)
    return
  }
  store.on('board', (b) => send('board', b))

  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'media' || permission === 'clipboard-sanitized-write')
  })

  ipcMain.handle('state', () => store.snapshot())
  ipcMain.handle('settings:save', (_e, patch: Partial<Settings>) => {
    // 消息渠道由网关单独维护（批准名单、微信凭据），这里不覆盖
    const { channels: _ignored, ...rest } = patch
    store.mutate((d) => (d.settings = { ...d.settings, ...rest }))
    void orch.refreshCoders()
    return store.data.settings
  })
  ipcMain.handle('chat:send', (_e, text: string, opts: { voice: boolean }) => {
    void orch.handleUser(text, !!opts?.voice)
  })
  ipcMain.handle('chat:stop', () => orch.stop())
  ipcMain.handle('chat:clear', () => {
    store.mutate((d) => (d.messages = []))
    orch.resetMemory()
  })
  ipcMain.handle('chat:compact', () => orch.compactNow())
  ipcMain.handle('voice:asr', (_e, b64: string) => asr(store.data.settings, b64))
  ipcMain.handle('voice:tts', async (_e, text: string) => {
    if (!store.data.settings.dashscopeKey) return null
    return tts(store.data.settings, text)
  })
  // 流式合成：片段通过 tts:chunk 推送给界面
  const ttsJobs = new Map<string, AbortController>()
  ipcMain.handle('voice:tts-stream', async (e, reqId: string, text: string) => {
    const ac = new AbortController()
    ttsJobs.set(reqId, ac)
    const push = (msg: Record<string, unknown>): void => {
      if (!e.sender.isDestroyed()) e.sender.send('tts:chunk', { reqId, ...msg })
    }
    try {
      if (!store.data.settings.dashscopeKey) throw new Error('nokey')
      await ttsStream(store.data.settings, text, (bytes, kind) => push({ bytes, kind }), ac.signal)
      push({ done: true })
    } catch (err: any) {
      push({ done: true, error: ac.signal.aborted ? 'aborted' : (err?.message ?? String(err)) })
    } finally {
      ttsJobs.delete(reqId)
    }
  })
  ipcMain.handle('voice:tts-cancel', () => {
    for (const ac of ttsJobs.values()) ac.abort()
    ttsJobs.clear()
  })
  ipcMain.handle('test:deepseek', async () => {
    const s = store.data.settings
    try {
      const out = await testChat(s.deepseekBase, s.deepseekKey, s.mainModel)
      return { ok: true, detail: `${s.mainModel} 回应：${out}` }
    } catch (e: any) {
      return { ok: false, detail: e?.message ?? String(e) }
    }
  })
  ipcMain.handle('test:dashscope', async () => {
    try {
      return await testDashscope(store.data.settings)
    } catch (e: any) {
      return { ok: false, detail: e?.message ?? String(e) }
    }
  })
  ipcMain.handle('mic:request', async () => {
    if (process.platform !== 'darwin') return true
    if (systemPreferences.getMediaAccessStatus('microphone') === 'granted') return true
    return systemPreferences.askForMediaAccess('microphone')
  })
  ipcMain.handle('workspace:open', async (_e, projectId?: string) => {
    const dir = projectId ? orch.projectDir(projectId) : store.workspaceRoot
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
  })
  ipcMain.handle('workspace:file', async (_e, projectId: string, file: string) => {
    await shell.openPath(isAbsolute(file) ? file : join(orch.projectDir(projectId), file))
  })
  ipcMain.handle('task:status', (_e, id: string, status: TaskStatus) => orch.updateTask(id, { status }))
  ipcMain.handle('task:add', (_e, projectId: string, title: string) => orch.addTask(projectId, title))
  ipcMain.handle('task:update', (_e, id: string, patch: { title?: string; status?: TaskStatus }) => orch.updateTask(id, patch))
  ipcMain.handle('task:delete', (_e, id: string) => orch.deleteTask(id))
  ipcMain.handle('project:update', (_e, id: string, patch: { name?: string; status?: ProjectStatus }) => orch.updateProject(id, patch))
  ipcMain.handle('agent:continue', (_e, id: string, text: string) => {
    try {
      const a = orch.continueAgent(id, text)
      return { ok: true, detail: `${a.name} 已开始第 ${a.runs} 轮` }
    } catch (e: any) {
      return { ok: false, detail: e?.message ?? String(e) }
    }
  })
  ipcMain.handle('project:delete', (_e, id: string) => orch.deleteProject(id))
  ipcMain.handle('agent:stop', (_e, id: string) => orch.stopAgent(id))
  ipcMain.handle('agent:remove', (_e, id: string) => orch.removeAgent(id))
  ipcMain.handle('path:open', async (_e, p: string) => {
    if (isAbsolute(p) && existsSync(p)) await shell.openPath(p)
  })

  // ── 编程智能体 ──
  void orch.refreshCoders()
  ipcMain.handle('coders:detect', () => orch.refreshCoders(true))
  ipcMain.handle('coders:install', async (_e, id: CoderId) => {
    const r = await installCoder(id, (line) => send('coders:log', { id, line }))
    await orch.refreshCoders(true)
    return r
  })
  ipcMain.handle('coders:auth', (_e, id: CoderId) => openAuthTerminal(id))
  ipcMain.handle('coders:test', async (_e, id: CoderId) => {
    const dir = join(app.getPath('temp'), 'xuanshu-coder-test')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    return testCoder(id, store.data.settings, dir)
  })
  // 消息渠道
  const gw = new Gateway(store, orch)
  gateway = gw
  gw.on('state', (st) => send('gateway', st))
  ipcMain.handle('gateway:state', () => gw.state())
  ipcMain.handle('gateway:save', (_e, id: ChannelId, cfg: ChannelConfig) => gw.save(id, cfg))
  ipcMain.handle('gateway:approve', (_e, id: ChannelId, sender: string, ok: boolean) => gw.approve(id, sender, ok))
  ipcMain.handle('gateway:remove', (_e, id: ChannelId, sender: string) => gw.removeContact(id, sender))
  ipcMain.handle('gateway:wx-login', () => void gw.weixinLogin())
  ipcMain.handle('gateway:wx-pin', (_e, v: string) => gw.weixinPin(v))
  ipcMain.handle('gateway:wx-logout', () => gw.weixinLogout())
  void gw.startAll()

  ipcMain.handle('coders:ccswitch', async () => {
    const app1 = '/Applications/CC Switch.app'
    if (!existsSync(app1)) return false
    await shell.openPath(app1)
    return true
  })

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  store?.flush()
  void gateway?.stopAll()
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// ───────── 调试自检：XS_SELFTEST=<提示语>，使用独立数据目录 ─────────
function prepareSelftest(): void {
  const real = join(app.getPath('userData'), 'xuanshu.json')
  const dir = join(app.getPath('temp'), 'xuanshu-selftest')
  require('fs').rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  if (existsSync(real)) {
    const settings = JSON.parse(require('fs').readFileSync(real, 'utf8')).settings
    if (process.env['XS_CTXWINDOW']) settings.contextWindow = Number(process.env['XS_CTXWINDOW'])
    require('fs').writeFileSync(join(dir, 'xuanshu.json'), JSON.stringify({ settings }))
  }
  app.setPath('userData', dir)
}

async function runSelftest(prompt: string): Promise<void> {
  const log = (...a: unknown[]): void => console.log('[selftest]', ...a)
  const coders = await orch.refreshCoders(true)
  for (const c of coders) log(c.id, c.installed ? `installed ${c.version}` : c.appOnly ? 'app-only' : 'missing', c.authLabel)
  const tmp = join(app.getPath('temp'), 'xuanshu-coder-test')
  mkdirSync(tmp, { recursive: true })
  if (prompt === 'latency') {
    const st = store.data.settings
    const t0 = Date.now()
    const bytes = await tts(st, '好的，我这就去看看那个文件夹。')
    const t1 = Date.now()
    const heard = await asr(st, Buffer.from(bytes).toString('base64'), 24000)
    const t2 = Date.now()
    log(`tts ${t1 - t0}ms (${Math.round(bytes.length / 1024)}KB) · asr ${t2 - t1}ms 「${heard}」`)
    for (const thinking of [true, false]) {
      for (let k = 0; k < 2; k++) {
        const s0 = Date.now()
        let first = 0
        let firstReason = 0
        await chatStream({
          base: st.deepseekBase,
          key: st.deepseekKey,
          model: st.mainModel,
          thinking,
          messages: [
            { role: 'system', content: '你是语音助手，用一两句口语回答。' },
            { role: 'user', content: '帮我看看今天适合做什么运动' }
          ],
          onReasoning: () => (firstReason ||= Date.now() - s0),
          onDelta: () => (first ||= Date.now() - s0)
        })
        log(`deepseek thinking=${thinking} 首个思考字 ${firstReason}ms · 首个回答字 ${first}ms · 总 ${Date.now() - s0}ms`)
      }
    }
    return app.quit()
  }
  if (prompt === 'gateway') {
    const gw = new Gateway(store, orch)
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    // 1) 真实凭据校验：假凭据应得到明确错误
    await Promise.all([
      gw.save('feishu', { enabled: true, policy: 'pairing', allow: [], creds: { appId: 'cli_fake000000', appSecret: 'fake' } }),
      gw.save('dingtalk', { enabled: true, policy: 'pairing', allow: [], creds: { clientId: 'dingfake000000', clientSecret: 'fake' } }),
      gw.save('wecom', { enabled: true, policy: 'pairing', allow: [], creds: { botId: 'fakebot', secret: 'fake' } })
    ])
    await wait(8000)
    for (const [k, v] of Object.entries(gw.state().status)) log(`status ${k}: ${v?.state} · ${v?.detail}`)
    await gw.stopAll()
    // 2) 微信：只取二维码，不扫码
    void gw.weixinLogin()
    for (let i = 0; i < 20 && !gw.state().weixinLogin?.qr && gw.state().weixinLogin?.stage !== 'error'; i++) await wait(500)
    const wl = gw.state().weixinLogin
    log(`weixin login: ${wl?.stage} · ${wl?.detail} · qr=${wl?.qr ? wl.qr.slice(0, 30) + '…(' + wl.qr.length + ')' : 'none'}`)
    await gw.stopAll()
    // 3) 模拟渠道消息：配对 → 批准 → 对话 → 子智能体回报
    const sent: string[] = []
    const fake: any = {
      id: 'feishu',
      start: async () => undefined,
      stop: async () => undefined,
      reply: async (_m: unknown, t: string) => void sent.push('reply: ' + t.replace(/\s+/g, ' ').slice(0, 160)),
      send: async (chat: string, t: string) => void sent.push(`send(${chat}): ` + t.replace(/\s+/g, ' ').slice(0, 200))
    }
    ;(gw as any).adapters.set('feishu', fake)
    store.mutate((d) => (d.settings.channels = { feishu: { enabled: true, policy: 'pairing', allow: [], creds: {} } }))
    const msg = (id: string, text: string): any => ({ msgId: id, chatId: 'oc_test', senderId: 'ou_tester', senderName: '测试者', isGroup: false, text })
    await (gw as any).inbound('feishu', msg('m1', '你好'))
    log('pending:', JSON.stringify(gw.state().pending.map((p) => [p.name, p.code])))
    await gw.approve('feishu', 'ou_tester', true)
    await (gw as any).inbound('feishu', msg('m1', '你好'))
    log('dedupe ok:', sent.length)
    mkdirSync('/tmp/xs-gw', { recursive: true })
    require('fs').writeFileSync('/tmp/xs-gw/notes.md', '# 测试\n今天要买牛奶。\n')
    await (gw as any).inbound('feishu', msg('m2', '/tmp/xs-gw 里有什么文件？notes.md 写了什么？'))
    await (gw as any).inbound('feishu', msg('m3', '用 Claude Code 只读检查一下 /tmp/xs-gw 目录，统计有几个文件'))
    for (let i = 0; i < 100 && store.data.agents.some((a) => a.status === 'working' || a.status === 'thinking'); i++) await wait(3000)
    await wait(1000)
    for (const l of sent) log('  ', l)
    log('agents:', store.data.agents.map((a) => `${a.name} ${a.status} readonly=${!!a.readonly} origin=${a.origin?.channel}`).join(' | '))
    log('main msgs via:', store.data.messages.filter((m) => m.via).length)
    require('fs').rmSync('/tmp/xs-gw', { recursive: true, force: true })
    return app.quit()
  }
  if (prompt === 'voice') {
    log('voice →', JSON.stringify(await testDashscope(store.data.settings)))
    return app.quit()
  }
  log('test claude →', JSON.stringify(await testCoder('claude', store.data.settings, tmp)))
  if (prompt === '1') return app.quit()
  for (const [i, step] of prompt.split('|||').map((x) => x.trim()).filter(Boolean).entries()) {
    log(`===== 第 ${i + 1} 轮：${step}`)
    if (step === '!compact') {
      await orch.compactNow()
      const m = (store.data as any).memory
      log(`compacted: count=${m.count} summary=${String(m.summary).slice(0, 300).replace(/\n/g, ' ⏎ ')}`)
      log('context:', JSON.stringify(store.contextInfo()))
      continue
    }
    if (step.startsWith('!del ')) {
      // 模拟用户在看板上删除项目（按名称或子智能体名匹配）
      const key = step.slice(5).trim()
      const lastAgent = store.data.agents.at(-1)
      const p = (key === 'last' ? store.data.projects.find((x) => x.id === lastAgent?.projectId) : undefined) ?? store.data.projects.find((x) => x.name.includes(key)) ?? store.data.projects.find((x) => store.data.agents.some((a) => a.projectId === x.id && a.name.includes(key)))
      log('delete project:', p?.name ?? '(none)')
      if (p) orch.deleteProject(p.id)
      continue
    }
    await orch.handleUser(step, false)
    const last = store.data.messages.at(-1)
    log('main reply:', last?.content.slice(0, 300), '| tools:', JSON.stringify(last?.tools ?? []))
    log('context:', JSON.stringify(store.contextInfo()), 'memory.count=', (store.data as any).memory.count)
    const deadline = Date.now() + 8 * 60 * 1000
    while (Date.now() < deadline) {
      const busy = store.data.agents.filter((a) => a.status === 'working' || a.status === 'thinking')
      if (!busy.length) break
      await new Promise((r) => setTimeout(r, 3000))
    }
    for (const a of store.data.agents) {
      log(`agent ${a.name} [${a.engine ?? 'llm'}] ${a.status} runs=${a.runs ?? 1} session=${a.sessionId ? 'yes' : 'no'} cwd=${a.cwd ?? '-'}`)
      for (const l of a.log.slice(-12)) log('   ·', l.kind, l.text.slice(0, 140))
      log('   output:', (a.output ?? '').slice(0, 300))
      log('   files:', a.files.join(', '))
    }
    log('tasks:', store.data.tasks.map((t) => `${t.title}=${t.status}${t.note ? `(${t.note})` : ''}`).join(' | '))
    log('projects:', store.data.projects.map((p) => `${p.name}=${p.status}`).join(' | '))
  }
  log('tasks:', store.data.tasks.map((t) => `${t.title}=${t.status}`).join(' | '))
  store.flush()
  app.quit()
}
