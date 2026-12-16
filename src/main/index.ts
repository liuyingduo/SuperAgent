import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, nativeTheme, Notification, session, shell, systemPreferences } from 'electron'
import { existsSync, mkdirSync } from 'fs'
import { isAbsolute, join } from 'path'
import { Store } from './store'
import { Orchestrator } from './orchestrator'
import { chatStream, testChat } from './llm'
import { asr, tts, ttsOpus, ttsStream, testDashscope } from './voice'
import { aesEcbDecrypt, aesEcbEncrypt, parseAesKey } from './gateway/weixin'
import { plainText } from './gateway/types'
import { installCoder, openAuthTerminal, testCoder } from './coders'
import { Gateway } from './gateway'
import { Sky } from './sky'
import { Hand } from './sky/hand'
import type { ChannelConfig, ChannelId, ChatEvent, CoderId, ProjectStatus, Settings, TaskStatus } from '../shared/types'

let win: BrowserWindow | null = null
let store: Store
let orch: Orchestrator
let gateway: Gateway | null = null
let sky: Sky | null = null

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

  // ── 定时提醒 ──
  orch.onReminder = (r, text) => {
    if (Notification.isSupported()) {
      const n = new Notification({ title: r.kind === 'task' ? '玄枢 · 定时任务' : '玄枢 · 提醒', body: text, silent: false })
      n.on('click', () => {
        if (!win || win.isDestroyed()) createWindow()
        else win.show()
      })
      n.show()
    }
    // 只有提醒才播报；定时任务的结果在对话里看
    if (r.kind === 'remind') send('reminder', text)
  }
  ipcMain.handle('reminder:cancel', (_e, id: string) => void orch.reminders.cancel(id))
  orch.reminders.start()

  ipcMain.handle('coders:ccswitch', async () => {
    const app1 = '/Applications/CC Switch.app'
    if (!existsSync(app1)) return false
    await shell.openPath(app1)
    return true
  })

  // ── Sky 模式：用嘴操控电脑 ──
  sky = new Sky(store, orch, {
    showMain: () => {
      if (!win || win.isDestroyed()) createWindow()
      else win.show()
    },
    hideMain: () => win?.hide(),
    active: (on) => send('sky:active', on),
    chat: (e) => send('chat', e)
  })
  ipcMain.handle('sky:perms', () => ({
    accessibility: systemPreferences.isTrustedAccessibilityClient(false),
    screen: systemPreferences.getMediaAccessStatus('screen') === 'granted',
    microphone: systemPreferences.getMediaAccessStatus('microphone') === 'granted'
  }))
  ipcMain.handle('sky:open-perm', async (_e, kind: string) => {
    if (kind === 'microphone') {
      if (await systemPreferences.askForMediaAccess('microphone')) return
    }
    if (kind === 'accessibility') systemPreferences.isTrustedAccessibilityClient(true)
    // 录屏：要先正式申请一次，macOS 才会把玄枢列进「录屏与系统录音」。
    // 用辅助程序调系统的 CGRequestScreenCaptureAccess（子进程的申请记在玄枢名下）；不行再退回截屏接口
    if (kind === 'screen' && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
      const h = new Hand()
      try {
        await h.call('screenaccess', { request: true }, 8000)
      } catch {
        await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => undefined)
      } finally {
        // 系统提示框还在时别马上结束申请的进程
        setTimeout(() => h.stop(), 60_000)
      }
      await new Promise((r) => setTimeout(r, 600))
    }
    const pane = { accessibility: 'Privacy_Accessibility', screen: 'Privacy_ScreenCapture', microphone: 'Privacy_Microphone' }[kind]
    if (pane) await shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${pane}`)
  })
  ipcMain.handle('sky:start', () => sky!.start())
  ipcMain.handle('sky:stop', () => sky!.stop())
  // 全局快捷键 ⌃⌥空格：随时进入 / 退出 Sky
  globalShortcut.register('Control+Alt+Space', () => sky?.toggle())

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  orch?.reminders.stop()
  void sky?.stop()
  globalShortcut.unregisterAll()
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
  if (prompt === 'media') {
    const fs = require('fs')
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    const T0 = Date.now()
    const tlog = (...a: unknown[]): void => log(`+${((Date.now() - T0) / 1000).toFixed(1)}s`, ...a)
    const dir = '/tmp/xs-media'
    fs.rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    // 素材：截图（含文字）、PDF、Word、语音（无平台转写）
    const page = new BrowserWindow({ show: false, width: 640, height: 360, webPreferences: { offscreen: true } })
    await page.loadURL(
      'data:text/html;charset=utf-8,' +
        encodeURIComponent('<body style="font:28px PingFang SC;padding:30px;background:#fff"><h2>报销单</h2><p>项目：出租车</p><p>金额：¥128.50</p><p>日期：2026-12-15</p></body>')
    )
    await wait(500)
    const png = (await page.webContents.capturePage()).toPNG()
    const pdf = await page.webContents.printToPDF({})
    page.destroy()
    tlog(`assets png=${png.length} pdf=${pdf.length}`)
    fs.writeFileSync(`${dir}/doc.html`, '<meta charset="utf-8"><h1>周会纪要</h1><p>决定：下周三前上线 2.0 版本，负责人小王。</p>')
    await new Promise((r) => require('child_process').execFile('/usr/bin/textutil', ['-convert', 'docx', `${dir}/doc.html`, '-output', `${dir}/周会.docx`], r))
    const ogg = (await ttsOpus(store.data.settings, '帮我记一下，明天上午十点给张总回电话')).audio
    tlog(`voice ogg=${ogg.length}`)
    // 微信媒体加解密
    const wx = { aesEcbDecrypt, aesEcbEncrypt, parseAesKey }
    const key = require('crypto').randomBytes(16)
    const plain = Buffer.from('玄枢 media round trip '.repeat(7))
    const enc = wx.aesEcbEncrypt(plain, key)
    const ok1 = wx.aesEcbDecrypt(enc, wx.parseAesKey(key.toString('base64'))).equals(plain)
    const ok2 = wx.aesEcbDecrypt(enc, wx.parseAesKey(Buffer.from(key.toString('hex')).toString('base64'))).equals(plain)
    tlog(`weixin aes: cipher=${enc.length} expect=${Math.ceil((plain.length + 1) / 16) * 16} raw-key=${ok1} hex-key=${ok2}`)
    tlog('plainText:', JSON.stringify(plainText('## 结论\n| 项 | 值 |\n|---|---|\n| 金额 | 128.5 |\n- [x] 已报销\n**完成**')))

    const gw = new Gateway(store, orch)
    const sent: string[] = []
    const files: string[] = []
    const fake: any = {
      id: 'feishu',
      voiceReply: true,
      start: async () => undefined,
      stop: async () => undefined,
      reply: async (_m: unknown, t: string) => void sent.push('reply: ' + t.replace(/\s+/g, ' ').slice(0, 220)),
      send: async (chat: string, t: string) => void sent.push(`send(${chat}): ` + t.replace(/\s+/g, ' ').slice(0, 200)),
      sendFile: async (_c: string, f: any) => {
        files.push(`${f.kind} ${f.name} ${f.size ?? ''}B${f.durationMs ? ` ${f.durationMs}ms` : ''}`)
        sent.push(`file: ${f.kind} ${f.name}`)
      }
    }
    ;(gw as any).adapters.set('feishu', fake)
    store.mutate((d) => (d.settings.channels = { feishu: { enabled: true, policy: 'open', allow: [], creds: {} } }))
    const msg = (id: string, text: string, media: any[]): any => ({ msgId: id, chatId: 'oc_t', senderId: 'ou_t', senderName: '测试者', isGroup: false, text, media })
    const prep = (gw as any).media
    const origPrep = prep.prepare.bind(prep)
    prep.prepare = async (m: any) => {
      const r = await origPrep(m)
      tlog(`   prepared voice=${r.voice}: ${r.text.replace(/\s+/g, ' ').slice(0, 260)}`)
      return r
    }
    const step = async (name: string, m: any): Promise<void> => {
      const t = Date.now()
      const n = sent.length
      await (gw as any).inbound('feishu', m)
      tlog(`${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`)
      for (const l of sent.slice(n)) tlog('   ', l)
    }
    await step('image', msg('i1', '这张单子多少钱？', [{ kind: 'image', fetch: async () => png }]))
    await step('pdf', msg('p1', '', [{ kind: 'file', name: '报销单.pdf', fetch: async () => pdf }]))
    await step('docx', msg('d1', '这份纪要定了什么？', [{ kind: 'file', name: '周会.docx', fetch: async () => fs.readFileSync(`${dir}/周会.docx`) }]))
    await step('voice', msg('v1', '', [{ kind: 'voice', fetch: async () => ogg }]))
    await step('send_file', msg('s1', '把刚才那张报销单的 PDF 发给我', []))
    await step('deliver', msg('a1', '派一位子智能体写一份三行的《电话提醒》文档（write_file 存成 md），写完就行，不用问我', []))
    for (let i = 0; i < 60 && store.data.agents.some((a) => a.status === 'working' || a.status === 'thinking'); i++) await wait(3000)
    await wait(1500)
    tlog('all sent:')
    for (const l of sent) tlog('   ', l)
    tlog('files:', JSON.stringify(files))
    const inbox = join(store.workspaceRoot, '收件箱')
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e: any) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name).slice(inbox.length)]))
    tlog('inbox:', existsSync(inbox) ? walk(inbox).join(' , ') : 'none')
    tlog('main tools:', store.data.messages.filter((m) => m.via).map((m) => (m.tools ?? []).join('/')).filter(Boolean).join(' | '))
    fs.rmSync(dir, { recursive: true, force: true })
    return app.quit()
  }
  if (prompt === 'media2') {
    const fs = require('fs')
    const cp = require('child_process')
    const exec = (cmd: string, args: string[]): Promise<void> => new Promise((res, rej) => cp.execFile(cmd, args, (e: any) => (e ? rej(e) : res())))
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    const T0 = Date.now()
    const tlog = (...a: unknown[]): void => log(`+${((Date.now() - T0) / 1000).toFixed(1)}s`, ...a)
    const dir = '/tmp/xs-media2'
    fs.rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    // 素材：两张「幻灯片」→ 扫描版 PDF（纯图片）与带配音的视频
    const page = new BrowserWindow({ show: false, width: 800, height: 450, webPreferences: { offscreen: true } })
    const slide = async (html: string, out: string): Promise<void> => {
      await page.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<meta charset="utf-8"><body style="margin:0;font:34px PingFang SC;padding:50px;background:#fff;color:#111">${html}</body>`))
      await wait(400)
      fs.writeFileSync(out, (await page.webContents.capturePage()).toPNG())
    }
    await slide('<h1>季度复盘</h1><p>营收：420 万元，同比增长 18%</p>', `${dir}/s1.png`)
    await slide('<h1>下季度目标</h1><p>新增客户 60 家，上线会员体系</p>', `${dir}/s2.png`)
    page.destroy()
    await exec('/usr/bin/sips', ['-s', 'format', 'pdf', `${dir}/s1.png`, '--out', `${dir}/scan.pdf`])
    fs.writeFileSync(`${dir}/voice.ogg`, (await ttsOpus(store.data.settings, '大家好，这是季度复盘。营收四百二十万，下季度目标是新增六十家客户。')).audio)
    await exec('/opt/homebrew/bin/ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-t', '4', '-i', `${dir}/s1.png`, '-loop', '1', '-t', '4', '-i', `${dir}/s2.png`, '-i', `${dir}/voice.ogg`, '-filter_complex', '[0:v][1:v]concat=n=2:v=1[v]', '-map', '[v]', '-map', '2:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', `${dir}/demo.mp4`])
    tlog(`assets pdf=${fs.statSync(`${dir}/scan.pdf`).size} mp4=${fs.statSync(`${dir}/demo.mp4`).size}`)

    const gw = new Gateway(store, orch)
    const sent: string[] = []
    const fake: any = {
      id: 'feishu',
      start: async () => undefined,
      stop: async () => undefined,
      reply: async (_m: unknown, t: string) => void sent.push('reply: ' + t.replace(/\s+/g, ' ').slice(0, 260)),
      send: async (chat: string, t: string) => void sent.push(`send(${chat}): ` + t.replace(/\s+/g, ' ').slice(0, 260)),
      sendFile: async (_c: string, f: any) => void sent.push(`file: ${f.kind} ${f.name}`)
    }
    ;(gw as any).adapters.set('feishu', fake)
    store.mutate((d) => (d.settings.channels = { feishu: { enabled: true, policy: 'open', allow: [], creds: {} } }))
    const prep = (gw as any).media
    const origPrep = prep.prepare.bind(prep)
    prep.prepare = async (m: any) => {
      const r = await origPrep(m)
      tlog(`   prepared: ${r.text.replace(/\s+/g, ' ').slice(0, 420)}`)
      return r
    }
    const msg = (id: string, text: string, media: any[] = []): any => ({ msgId: id, chatId: 'oc_t', senderId: 'ou_t', senderName: '测试者', isGroup: false, text, media })
    const step = async (name: string, m: any): Promise<void> => {
      const t = Date.now()
      const n = sent.length
      await (gw as any).inbound('feishu', m)
      tlog(`${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`)
      for (const l of sent.slice(n)) tlog('   ', l)
    }
    await step('scan', msg('p1', '', [{ kind: 'file', name: '复盘扫描件.pdf', fetch: async () => fs.readFileSync(`${dir}/scan.pdf`) }]))
    await step('video', msg('v1', '这个视频讲了啥', [{ kind: 'video', fetch: async () => fs.readFileSync(`${dir}/demo.mp4`) }]))
    // 定时提醒
    await step('remind', msg('r1', '3 分钟后提醒我喝水', []))
    await step('task', msg('r2', '每个工作日早上 9 点，帮我看一下看板上各项目的进度，给我发一份简报', []))
    tlog('reminders:', JSON.stringify(orch.reminders.list().map((r) => [r.kind, r.repeat, new Date(r.at).toLocaleString('zh-CN', { hour12: false }), r.text, r.via?.channel])))
    const fired: string[] = []
    orch.onReminder = (r, text) => void fired.push(`${r.kind}: ${text}`)
    // 把两条都拨到现在，手动走一次调度
    const n0 = sent.length
    store.mutate((d) => d.reminders.forEach((r) => (r.at = Date.now() - 1000)))
    orch.reminders.tick()
    for (let i = 0; i < 40 && sent.length < n0 + 2; i++) await wait(1000)
    await wait(1500)
    tlog('fired:', JSON.stringify(fired))
    for (const l of sent.slice(n0)) tlog('   ', l)
    tlog('after fire:', JSON.stringify(orch.reminders.list().map((r) => [r.kind, r.repeat, new Date(r.at).toLocaleString('zh-CN', { hour12: false })])))
    await step('cancel', msg('r3', '把那个工作日简报的定时任务取消吧', []))
    tlog('left:', orch.reminders.list().length)
    // 桌面：迟到的一次性提醒
    const late = orch.reminders.add({ text: '桌面测试提醒', at: Date.now() + 60_000, repeat: 'none', kind: 'remind' })
    store.mutate(() => (late.at = Date.now() - 20 * 60_000))
    orch.reminders.tick()
    tlog('desktop note:', store.data.messages.filter((m) => m.role === 'note').slice(-1)[0]?.content)
    tlog('main tools:', store.data.messages.filter((m) => m.tools?.length).map((m) => m.tools!.join('/')).join(' | '))
    fs.rmSync(dir, { recursive: true, force: true })
    return app.quit()
  }
  if (prompt === 'sky') {
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    // 端到端：用语音合成说一句指令，当作麦克风输入喂给 Sky，观察实时模型的工具调用
    const s1 = new Sky(store, orch, { showMain: () => undefined, hideMain: () => undefined, active: () => undefined, chat: () => undefined })
    const sk = s1 as any
    const T0 = Date.now()
    const log = (...a: unknown[]): void => console.log('[selftest]', `+${((Date.now() - T0) / 1000).toFixed(2)}s`, ...a)
    const onEvent = sk.onEvent.bind(sk)
    sk.onEvent = (e: any) => {
      if (!/audio\.delta|transcript\.delta|arguments\.delta|content_part|output_item/.test(e.type)) {
        const extra = e.type === 'error' ? JSON.stringify(e.error) : e.type.includes('transcription.completed') ? e.transcript : e.type === 'response.function_call_arguments.done' ? `${e.name} ${e.arguments}` : e.type === 'response.done' ? e.response?.status : e.type === 'session.updated' ? `tools=${e.session?.tools?.length} td=${JSON.stringify(e.session?.turn_detection)} voice=${e.session?.voice}` : ''
        log('ev', e.type, String(extra ?? '').slice(0, 300))
      }
      onEvent(e)
    }
    const runTool = sk.runTool.bind(sk)
    sk.runTool = async (n: string, a: any, seq: number) => {
      const t0 = Date.now()
      const out = await runTool(n, a, seq).catch((e: any) => `ERR ${e?.message}`)
      log(`tool ${n} ${JSON.stringify(a)} → (${Date.now() - t0}ms) ${String(out).slice(0, 400).replace(/\n/g, ' ⏎ ')}`)
      return out
    }
    log('start', JSON.stringify(await s1.start({ skipTrust: true })), 'model', sk.model)
    for (let i = 0; i < 60 && !sk.ready; i++) await wait(250)
    log('ready', sk.ready, 'overlay bounds', JSON.stringify(sk.overlay?.getBounds()), 'screen', JSON.stringify(await sk.screenGeometry()))
    const say = async (text: string): Promise<void> => {
      const chunks: Buffer[] = []
      await ttsStream(store.data.settings, text, (b: Uint8Array) => chunks.push(Buffer.from(b)))
      const pcm24 = Buffer.concat(chunks)
      const n = Math.floor(pcm24.length / 2)
      const out = Buffer.alloc(Math.floor((n * 2) / 3) * 2)
      for (let i = 0; i < out.length / 2; i++) out.writeInt16LE(pcm24.readInt16LE(Math.min(n - 1, Math.floor(i * 1.5)) * 2), i * 2)
      const silence = Buffer.alloc(3200)
      for (let k = 0; k < 5; k++) { sk.mic(silence); await wait(100) }
      for (let off = 0; off < out.length; off += 3200) { sk.mic(out.subarray(off, off + 3200)); await wait(100) }
      for (let k = 0; k < 25; k++) { sk.mic(silence); await wait(100) }
    }
    const idle = async (ms: number): Promise<void> => {
      const end = Date.now() + ms
      let quiet = 0
      while (Date.now() < end) {
        await wait(250)
        quiet = !sk.responding && !sk.inControl && sk.state.phase !== 'acting' ? quiet + 250 : 0
        if (quiet > 4000) break
        sk.mic(Buffer.alloc(3200))
      }
    }
    const before = require('child_process').execSync('pgrep -x Calculator || true').toString().trim()
    for (const line of (process.env['XS_SKY_SAY'] ?? '帮我打开计算器').split('|||')) {
      log('===== 说：', line)
      await say(line.trim())
      await idle(40000)
      log('state', JSON.stringify({ ...sk.state, rect: undefined }))
    }
    if (!before) require('child_process').execSync('pkill -x Calculator || true')
    await s1.stop()
    log('messages', JSON.stringify(store.data.messages.filter((m: any) => m.sky).map((m: any) => `${m.role}:${m.content}${m.tools ? ' [' + m.tools.join('；') + ']' : ''}`)))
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
