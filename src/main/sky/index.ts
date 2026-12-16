// Sky 模式：用嘴操控电脑
// 百炼实时语音模型（边听边说、可调工具）+ 辅助功能接口（读界面结构、执行动作）+ 刘海处的叠加层
import { BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen, systemPreferences, type IpcMainEvent } from 'electron'
import { join } from 'path'
import WebSocket from 'ws'
import { dashscopeHost } from '../voice'
import { visionAsk } from '../vision'
import type { Store } from '../store'
import type { Orchestrator } from '../orchestrator'
import type { ChatEvent, ChatMessage, Settings, SkyRect, SkyScreen, SkyState } from '../../shared/types'
import { Hand, describe, type HandItem, type Snapshot } from './hand'

const uid = (): string => Math.random().toString(36).slice(2, 10)
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Qwen-Audio 3.0 实时模型可用的系统音色 */
const AUDIO_VOICES = ['longanqian', 'longanlingxin', 'longanlingxi', 'longanxiaoxin', 'longanlufeng']

/** 名称里带这些字的按钮，点下去通常无法撤销 */
const RISKY = /发送|send|删除|delete|废纸篓|trash|移除|remove|清空|付款|支付|\bpay\b|购买|\bbuy\b|下单|提交|submit|转账|发布|publish|退出登录|log ?out|sign ?out|卸载|uninstall|抹掉|erase|格式化|全部回复|reply all|永久/i
/** 在这些应用里按回车就是发消息 */
const MESSAGING = new Set([
  'com.tencent.xinWeChat',
  'com.tencent.qq',
  'com.apple.MobileSMS',
  'com.apple.mail',
  'com.tinyspeck.slackmacgap',
  'com.electron.lark',
  'com.bytedance.lark',
  'com.larksuite.larkApp',
  'com.alibaba.DingTalkMac',
  'com.tencent.WeWorkMac',
  'ru.keepcoder.Telegram',
  'org.telegram.desktop',
  'com.microsoft.teams2',
  'net.whatsapp.WhatsApp',
  'com.hnc.Discord',
  'com.microsoft.Outlook'
])

const TOOLS = [
  {
    name: 'see_screen',
    description: '查看当前前台窗口：列出可操作的元素（带编号 #id）和文字。不确定界面状态、或要找按钮时先调用。question 可以让视觉模型回答画面上的具体问题（如图片内容、图表数字、哪里有红点）。',
    parameters: { type: 'object', properties: { question: { type: 'string', description: '想从画面里知道什么（可选）' } } }
  },
  {
    name: 'press',
    description: '点击 see_screen 列出的元素（按编号）。按钮、链接、标签页、列表行、菜单项都用它；输入框会被聚焦。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: '元素编号，来自最近一次界面列表' },
        double: { type: 'boolean', description: '双击（如打开文件）' },
        right: { type: 'boolean', description: '右键' }
      },
      required: ['id']
    }
  },
  {
    name: 'type_text',
    description: '输入文字。给 id 时先把该输入框清空再填入；不给 id 时在当前焦点处直接打字。submit=true 时输入后按回车（在聊天软件里等于发送）。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        id: { type: 'integer', description: '输入框编号（可选）' },
        submit: { type: 'boolean', description: '输入后按回车' }
      },
      required: ['text']
    }
  },
  {
    name: 'key',
    description: '按快捷键或功能键，如 "cmd+t"、"cmd+w"、"cmd+shift+n"、"enter"、"esc"、"tab"、"down"、"cmd+v"、"cmd+space"。',
    parameters: { type: 'object', properties: { combo: { type: 'string' } }, required: ['combo'] }
  },
  {
    name: 'open',
    description: '打开应用（如「微信」「Safari」「访达」「备忘录」）或网址/文件夹链接（https://…、file:///…）。',
    parameters: { type: 'object', properties: { app: { type: 'string' }, url: { type: 'string' } } }
  },
  {
    name: 'menu',
    description: '点击前台应用菜单栏里的菜单，如 ["文件","新建窗口"]、["窗口","最小化"]、["编辑","全选"]。',
    parameters: { type: 'object', properties: { path: { type: 'array', items: { type: 'string' } } }, required: ['path'] }
  },
  {
    name: 'scroll',
    description: '滚动页面或列表。',
    parameters: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
        amount: { type: 'integer', description: '行数，默认 8' },
        id: { type: 'integer', description: '在哪个元素上滚动（可选）' }
      },
      required: ['direction']
    }
  },
  {
    name: 'click_on',
    description: '界面列表里找不到目标时（网页画布、游戏、图片等），按文字描述在画面上找到并点击，如「左上角的红色关闭按钮」「第二张图片」。',
    parameters: {
      type: 'object',
      properties: { description: { type: 'string' }, double: { type: 'boolean' }, right: { type: 'boolean' } },
      required: ['description']
    }
  },
  {
    name: 'delegate',
    description: '把需要长时间思考或在后台执行的事交给玄枢的工作台（写代码、调研、写文档、建项目、派子智能体）。只用于不是「点点屏幕」就能完成的事。',
    parameters: { type: 'object', properties: { task: { type: 'string', description: '完整、具体的任务说明' } }, required: ['task'] }
  },
  {
    name: 'exit_sky',
    description: '用户要求退出 Sky 模式、回到玄枢窗口时调用。',
    parameters: { type: 'object', properties: {} }
  }
]

interface PendingCall {
  call_id: string
  name: string
  arguments: string
}

export interface SkyHooks {
  showMain(): void
  hideMain(): void
  active(on: boolean): void
  chat(e: ChatEvent): void
}

export class Sky {
  private overlay: BrowserWindow | null = null
  private ws: WebSocket | null = null
  private hand = new Hand()
  private state: SkyState = { phase: 'off' }
  private isActive = false
  private ready = false
  private intentionalClose = false
  private reconnects = 0
  private model = ''
  // 本轮对话
  private responding = false
  private calls: PendingCall[] = []
  private replyText = ''
  private userText = ''
  private toolLabels: string[] = []
  /** 从第一次调用工具起，到一轮不再调用工具的回复结束为止，玄枢「握着」鼠标键盘 */
  private inControl = false
  private abortSeq = 0
  private exitAfterReply = false
  // 屏幕
  private lastSnap: Snapshot | null = null
  private frameTimer: NodeJS.Timeout | null = null
  private screenInfo: SkyScreen | null = null
  // 接管检测
  private cursorTimer: NodeJS.Timeout | null = null
  private lastCursor: { x: number; y: number } | null = null
  private ignoreCursorUntil = 0
  private countdown: { done: (go: boolean) => void } | null = null

  constructor(
    private store: Store,
    private orch: Orchestrator,
    private hooks: SkyHooks
  ) {
    ipcMain.handle('sky:screen', () => this.screenGeometry())
    ipcMain.on('sky:mic', (_e: IpcMainEvent, pcm: Uint8Array) => this.mic(pcm))
    ipcMain.on('sky:cancel', () => this.cancelCountdown('你点了取消'))
    ipcMain.on('sky:hover', (_e: IpcMainEvent, inside: boolean) => {
      this.overlay?.setIgnoreMouseEvents(!inside, { forward: true })
    })
    ipcMain.on('sky:exit', () => void this.stop())
  }

  private get s(): Settings {
    return this.store.data.settings
  }

  get active(): boolean {
    return this.isActive
  }

  // ───────── 启停 ─────────
  async start(opts: { skipTrust?: boolean } = {}): Promise<{ ok: boolean; error?: string }> {
    if (this.isActive) return { ok: true }
    if (!this.s.dashscopeKey) return { ok: false, error: '请先在「设置」里填写阿里云百炼 API Key。' }
    if (!opts.skipTrust) try {
      const trusted = await this.hand.call<boolean>('trusted', { prompt: false })
      if (!trusted) {
        await this.hand.call('trusted', { prompt: true }).catch(() => undefined)
        return { ok: false, error: '需要「辅助功能」权限才能替你操作电脑。请在系统设置里打开玄枢的开关后再试。' }
      }
    } catch (e: any) {
      return { ok: false, error: `操控组件启动失败：${e?.message ?? e}` }
    }
    this.isActive = true
    this.intentionalClose = false
    this.reconnects = 0
    this.model = this.pickModel()
    this.setState({ phase: 'connecting', model: this.model, user: undefined, reply: undefined, action: undefined, rect: undefined, error: undefined })
    this.createOverlay()
    this.hooks.hideMain()
    this.hooks.active(true)
    this.connect()
    this.watchCursor()
    return { ok: true }
  }

  async stop(): Promise<void> {
    if (!this.isActive) return
    this.isActive = false
    this.intentionalClose = true
    this.cancelCountdown('已退出')
    this.abortSeq++
    this.flushTurnToChat()
    if (this.frameTimer) clearInterval(this.frameTimer)
    this.frameTimer = null
    if (this.cursorTimer) clearInterval(this.cursorTimer)
    this.cursorTimer = null
    try {
      this.ws?.close()
    } catch {
      /* 已关闭 */
    }
    this.ws = null
    this.ready = false
    this.hand.stop()
    this.overlay?.close()
    this.overlay = null
    this.state = { phase: 'off' }
    this.hooks.showMain()
    this.hooks.active(false)
  }

  toggle(): void {
    if (this.isActive) void this.stop()
    else
      void this.start().then((r) => {
        if (!r.ok) this.hooks.showMain()
      })
  }

  private pickModel(): string {
    if (this.s.skyModel && this.s.skyModel !== 'auto') return this.s.skyModel
    // Token Plan 套餐里只有 qwen-audio-3.0-realtime-plus；填了业务空间 ID 的按量付费账号可用能看视频的全模态模型
    if (this.s.dashscopeKey.startsWith('sk-sp-')) return 'qwen-audio-3.0-realtime-plus'
    if (this.s.dashscopeWorkspace?.trim()) return 'qwen3.8-omni-flash-realtime'
    return 'qwen-audio-3.0-realtime-plus'
  }

  private get omni(): boolean {
    return this.model.includes('omni')
  }

  // ───────── 叠加层 ─────────
  private createOverlay(): void {
    const d = screen.getPrimaryDisplay()
    const w = new BrowserWindow({
      ...d.bounds,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      focusable: false,
      hasShadow: false,
      skipTaskbar: true,
      enableLargerThanScreen: true,
      alwaysOnTop: true,
      type: 'panel',
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: false,
        contextIsolation: true,
        backgroundThrottling: false
      }
    })
    w.setAlwaysOnTop(true, 'screen-saver')
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    w.setIgnoreMouseEvents(true, { forward: true })
    // 截图给模型看时不要把叠加层自己拍进去
    w.setContentProtection(true)
    w.once('ready-to-show', () => {
      w.showInactive()
      w.setBounds(d.bounds)
      this.pushState()
    })
    if (process.env['ELECTRON_RENDERER_URL']) void w.loadURL(process.env['ELECTRON_RENDERER_URL'] + '/overlay.html')
    else void w.loadFile(join(__dirname, '../renderer/overlay.html'))
    this.overlay = w
  }

  private async screenGeometry(): Promise<SkyScreen> {
    if (this.screenInfo) return this.screenInfo
    const d = screen.getPrimaryDisplay()
    try {
      this.screenInfo = await this.hand.call<SkyScreen>('screen')
    } catch {
      this.screenInfo = { w: d.bounds.width, h: d.bounds.height, menubar: d.workArea.y - d.bounds.y, notch: { width: 0, height: 0 } }
    }
    return this.screenInfo
  }

  private setState(patch: Partial<SkyState>): void {
    this.state = { ...this.state, ...patch }
    this.pushState()
  }

  private pushState(): void {
    if (this.overlay && !this.overlay.isDestroyed()) this.overlay.webContents.send('sky:state', this.state)
  }

  private toOverlay(channel: string, payload?: unknown): void {
    if (this.overlay && !this.overlay.isDestroyed()) this.overlay.webContents.send(channel, payload)
  }

  // ───────── 实时语音连接 ─────────
  private connect(): void {
    const url = `${dashscopeHost(this.s).replace(/^http/, 'ws')}/api-ws/v1/realtime?model=${encodeURIComponent(this.model)}`
    const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${this.s.dashscopeKey}` } })
    this.ws = ws
    this.ready = false
    ws.on('unexpected-response', (_req, res) => {
      let body = ''
      res.on('data', (d: Buffer) => (body += d))
      res.on('end', () => this.fail(`连接被拒绝（${res.statusCode}）：${body.slice(0, 160)}`))
    })
    ws.on('message', (data) => {
      let e: any
      try {
        e = JSON.parse(String(data))
      } catch {
        return
      }
      this.onEvent(e)
    })
    ws.on('error', (err) => console.warn('[sky] ws error', err.message))
    ws.on('close', () => {
      if (this.ws !== ws) return
      this.ready = false
      if (!this.isActive || this.intentionalClose) return
      if (this.reconnects++ < 3) {
        this.setState({ phase: 'connecting', reply: '连接断了，正在重连…' })
        setTimeout(() => this.isActive && this.connect(), 800)
      } else this.fail('实时语音连接多次断开，请检查网络后重新进入。')
    })
  }

  private fail(msg: string): void {
    console.warn('[sky]', msg)
    this.setState({ phase: 'error', error: msg })
  }

  private sendWs(e: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ event_id: 'ev_' + uid(), ...e }))
  }

  private sessionConfig(): Record<string, unknown> {
    const voice = this.s.skyVoice?.trim() || (AUDIO_VOICES.includes(this.s.ttsVoice) ? this.s.ttsVoice : 'longanlingxin')
    // 没有录屏权限时不给「按画面点击」，免得调用截屏弹出系统授权框
    const tools = TOOLS.filter((f) => this.screenOk() || f.name !== 'click_on').map((f) => ({ type: 'function', function: f }))
    const instructions = this.instructions()
    if (this.omni)
      return {
        modalities: ['text', 'audio'],
        instructions,
        audio: { input: { format: { type: 'pcm', sample_rate: 16000 } }, output: { voice, format: { type: 'pcm', sample_rate: 24000 } } },
        input_audio_transcription: { model: 'qwen3-asr-flash-realtime' },
        turn_detection: { type: 'semantic_vad' },
        tools
      }
    return {
      modalities: ['text', 'audio'],
      voice,
      instructions,
      input_audio_format: 'pcm',
      output_audio_format: 'pcm',
      turn_detection: { type: 'smart_turn_v2' },
      max_history_turns: 40,
      tools
    }
  }

  private instructions(): string {
    const name = this.s.userName?.trim()
    const mem = this.store.data.memory?.summary?.slice(0, 1200)
    const projects = this.store.data.projects
      .filter((p) => p.status !== 'done')
      .slice(0, 8)
      .map((p) => p.name)
      .join('、')
    return `你是「玄枢」，现在处于 Sky 模式：用户不碰电脑，只用嘴说，你替他操作这台 Mac。
说话方式：像坐在旁边帮忙的人，口语、极简，一次一句。动手时不要先长篇解释，直接做；做完用一句话说结果。不要念编号、坐标、英文角色名。
操作方法：
- 先 see_screen 看清当前窗口（会列出带 #编号 的元素），再用 press / type_text / key / menu / scroll 操作；每次操作后会自动返回新的界面列表，接着做下一步，不必每步都重新 see_screen。
- 能用快捷键或菜单一步到位就别一层层点；打开应用用 open。
${
      this.screenOk()
        ? '- 列表里找不到目标（画布、网页图片、游戏）时用 click_on 按描述点击；要读懂图片或图表时 see_screen 带 question。'
        : '- 用户没有开「屏幕录制」权限：你看不到画面，只能按 see_screen 的元素列表操作。需要看图片、图表或网页画面时，告诉用户退出 Sky 后在设置里开启屏幕录制。'
    }
- 一句话里有多个步骤就连续调用工具，中途不要停下来问。确实有歧义（发给哪个同名联系人、删哪个文件）才问一句。
- 写代码、调研、写长文档这类需要长时间工作的事，用 delegate 交给玄枢工作台。
安全：发送、删除、付款这类操作系统会自动等待几秒，用户可以喊停；被取消就不要重试，问用户怎么办。用户动了鼠标表示他接管了，立即停手等他说话。
用户说「退出」「回去吧」「不用了」时调用 exit_sky。
${name ? `用户称呼：${name}。` : ''}${projects ? `进行中的项目：${projects}。` : ''}${mem ? `\n此前对话的要点：${mem}` : ''}`
  }

  // ───────── 事件处理 ─────────
  private onEvent(e: any): void {
    switch (e.type) {
      case 'session.created':
        this.sendWs({ type: 'session.update', session: this.sessionConfig() })
        break
      case 'session.updated':
        if (!this.ready) {
          this.ready = true
          this.reconnects = 0
          this.setState({ phase: 'listening', error: undefined, reply: this.state.reply ? undefined : undefined })
        }
        break
      case 'input_audio_buffer.speech_started':
        this.onSpeechStart()
        break
      case 'input_audio_buffer.speech_stopped':
        this.stopFrames()
        if (this.state.phase === 'hearing') this.setState({ phase: 'thinking' })
        break
      case 'conversation.item.input_audio_transcription.delta':
        this.setState({ user: (this.state.user ?? '') + (e.delta ?? '') })
        break
      case 'conversation.item.input_audio_transcription.completed': {
        const text = String(e.transcript ?? '').trim()
        if (text) {
          this.userText = text
          this.setState({ user: text })
          // 这一轮已经做完（转写比回复还慢）时直接补记，否则等这一轮结束一起记，保证先问后答
          if (!this.responding && !this.inControl) this.flushTurnToChat()
        }
        break
      }
      case 'response.created':
        this.responding = true
        this.calls = []
        if (this.state.phase !== 'acting' && this.state.phase !== 'countdown') this.setState({ phase: 'thinking' })
        break
      case 'response.audio.delta':
        if (e.delta) {
          this.toOverlay('sky:audio', Buffer.from(e.delta, 'base64'))
          if (this.state.phase === 'thinking' || this.state.phase === 'listening') this.setState({ phase: 'speaking' })
        }
        break
      case 'response.audio_transcript.delta':
      case 'response.text.delta':
        this.replyText += e.delta ?? ''
        this.setState({ reply: this.replyText })
        break
      case 'response.function_call_arguments.done':
        this.calls.push({ call_id: e.call_id, name: e.name, arguments: e.arguments ?? '{}' })
        break
      case 'response.done':
        this.onResponseDone(e.response)
        break
      case 'error':
        // 没有可取消的回复等无害错误不打扰用户
        if (!/cancel|no active response|none active/i.test(JSON.stringify(e.error ?? ''))) {
          console.warn('[sky] server error', JSON.stringify(e.error ?? e).slice(0, 300))
          if (!this.ready) this.fail(`实时语音模型报错：${e.error?.message ?? '未知错误'}`)
        }
        break
    }
  }

  private onSpeechStart(): void {
    // 用户开口：停掉正在说的话、正在做的动作和倒计时
    if (this.responding) {
      this.sendWs({ type: 'response.cancel' })
      this.toOverlay('sky:flush')
    }
    this.cancelCountdown('你开口了')
    this.flushTurnToChat()
    if (this.inControl) this.abortSeq++
    this.inControl = false
    this.setState({ phase: 'hearing', user: '', reply: undefined, action: undefined, rect: undefined })
    this.replyText = ''
    if (this.omni) this.startFrames()
  }

  private onResponseDone(resp: any): void {
    this.responding = false
    const calls = this.calls
    this.calls = []
    if (resp?.status === 'cancelled') return
    if (calls.length) {
      void this.runCalls(calls)
      return
    }
    // 这一轮不再调用工具：交还控制
    this.inControl = false
    this.setState({ phase: 'listening', action: undefined, rect: undefined })
    this.flushTurnToChat()
    if (this.exitAfterReply) {
      this.exitAfterReply = false
      setTimeout(() => void this.stop(), 1800)
    }
  }

  private async runCalls(calls: PendingCall[]): Promise<void> {
    this.inControl = true
    const seq = this.abortSeq
    let interrupted = false
    for (const c of calls) {
      let output: string
      if (interrupted || seq !== this.abortSeq || !this.isActive) {
        interrupted = true
        output = '没有执行：用户打断或接管了。'
      } else {
        let args: any = {}
        try {
          args = JSON.parse(c.arguments || '{}')
        } catch {
          /* 参数不是合法 JSON */
        }
        const mark = this.toolLabels.length
        try {
          output = await this.runTool(c.name, args, seq)
        } catch (e: any) {
          output = `失败：${e?.message ?? e}`
          if (this.toolLabels.length > mark) this.toolLabels[this.toolLabels.length - 1] += '（未成功）'
        }
        if (seq !== this.abortSeq) interrupted = true
      }
      this.sendWs({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: c.call_id, output } })
    }
    if (!this.isActive) return
    // 被打断时，用户的新话会自然触发下一轮；接管时等用户发话
    if (!interrupted) this.sendWs({ type: 'response.create' })
  }

  // ───────── 工具 ─────────
  private async runTool(name: string, a: any, seq: number): Promise<string> {
    const aborted = (): boolean => seq !== this.abortSeq || !this.isActive
    switch (name) {
      case 'see_screen': {
        this.act('查看屏幕')
        const snap = await this.snapshot()
        let out = describe(snap)
        if ((a.question || snap.items.length < 6) && !this.screenOk()) {
          if (a.question) out += '\n（没有屏幕录制权限，看不了画面，只能根据上面的元素列表判断）'
        } else if (a.question || snap.items.length < 6) {
          const look = await this.vision(a.question ? `请用中文简洁回答：${a.question}` : '用中文简要描述屏幕上正在显示什么，以及可以点击的主要内容和它们的位置。').catch(
            (e) => `（看画面失败：${e?.message ?? e}）`
          )
          out += `\n画面：${look}`
        }
        return out
      }
      case 'press': {
        const it = this.item(a.id)
        if (!it) return `没有编号 #${a.id} 的元素，请先 see_screen。`
        const label = it.label ? `「${it.label}」` : ''
        const what = `${a.double ? '双击' : a.right ? '右键' : '点击'}${label || '#' + a.id}`
        if (RISKY.test(it.label ?? '') && !a.right) {
          const go = await this.confirmRisky(`${it.label}`, rectOf(it))
          if (!go) return `用户取消了「${it.label}」，没有执行。不要重试。`
        }
        if (aborted()) return '已停止。'
        this.act(what, rectOf(it))
        this.ignoreCursor(700)
        await this.hand.call('press', { target: a.id, double: !!a.double, right: !!a.right })
        return this.after(`已${what}。`)
      }
      case 'type_text': {
        const text = String(a.text ?? '')
        const it = a.id ? this.item(a.id) : undefined
        if (a.id && !it) return `没有编号 #${a.id} 的元素，请先 see_screen。`
        this.act(`输入「${text.length > 18 ? text.slice(0, 18) + '…' : text}」`, it ? rectOf(it) : undefined)
        this.ignoreCursor(600)
        if (it) await this.hand.call('setValue', { target: a.id, text })
        else await this.hand.call('type', { text }, 20000)
        if (a.submit) {
          await wait(120)
          const front = await this.hand.call<{ bundle: string }>('frontmost').catch(() => ({ bundle: '' }))
          const label = MESSAGING.has(front.bundle) ? `发送「${text.slice(0, 24)}」` : '提交'
          if (MESSAGING.has(front.bundle)) {
            const go = await this.confirmRisky(label, it ? rectOf(it) : undefined)
            if (!go) return `已输入，但用户取消了发送。不要重试。`
          }
          if (aborted()) return '已输入，未提交（已停止）。'
          await this.hand.call('key', { combo: 'enter' })
          return this.after(`已输入并${label.startsWith('发送') ? '发送' : '回车'}。`)
        }
        return this.after('已输入。')
      }
      case 'key': {
        const combo = String(a.combo ?? '').toLowerCase().replace(/\s+/g, '')
        const front = await this.hand.call<{ bundle: string }>('frontmost').catch(() => ({ bundle: '' }))
        let risky = ''
        if (/^(cmd\+)?(enter|return)$/.test(combo) && MESSAGING.has(front.bundle)) risky = '发送消息'
        if (/cmd\+(shift\+)?(delete|backspace)/.test(combo)) risky = '删除'
        if (risky) {
          const go = await this.confirmRisky(risky)
          if (!go) return `用户取消了「${risky}」。不要重试。`
        }
        if (aborted()) return '已停止。'
        this.act(`按 ${prettyCombo(combo)}`)
        await this.hand.call('key', { combo })
        return this.after(`已按 ${combo}。`)
      }
      case 'open': {
        if (a.url) {
          this.act(`打开 ${String(a.url).replace(/^https?:\/\//, '').slice(0, 36)}`)
          await this.hand.call('open', { url: a.url })
          return this.after('已打开链接。', 1200)
        }
        this.act(`打开「${a.app}」`)
        const r = await this.hand.call<{ app: string }>('open', { app: a.app }, 12000)
        return this.after(`已打开 ${r.app || a.app}。`, 1000)
      }
      case 'menu': {
        const path: string[] = Array.isArray(a.path) ? a.path.map(String) : []
        const last = path[path.length - 1] ?? ''
        if (RISKY.test(last)) {
          const go = await this.confirmRisky(last)
          if (!go) return `用户取消了「${last}」。不要重试。`
        }
        this.act(`菜单 ${path.join(' › ')}`)
        await this.hand.call('menu', { path })
        return this.after(`已点菜单 ${path.join(' › ')}。`)
      }
      case 'scroll': {
        const n = Math.max(1, Math.min(40, Number(a.amount) || 8))
        const dir = String(a.direction)
        const dy = dir === 'up' ? n : dir === 'down' ? -n : 0
        const dx = dir === 'left' ? n : dir === 'right' ? -n : 0
        this.act(`${{ up: '向上', down: '向下', left: '向左', right: '向右' }[dir] ?? ''}滚动`)
        this.ignoreCursor(500)
        await this.hand.call('scroll', { dx, dy, target: a.id })
        return this.after('已滚动。', 350)
      }
      case 'click_on': {
        this.act(`寻找「${a.description}」`)
        const pt = await this.locate(String(a.description))
        if (!pt) return `画面上没找到「${a.description}」。`
        if (RISKY.test(String(a.description))) {
          const go = await this.confirmRisky(String(a.description), { x: pt.x - 20, y: pt.y - 20, w: 40, h: 40 })
          if (!go) return `用户取消了。不要重试。`
        }
        if (aborted()) return '已停止。'
        this.act(`点击「${a.description}」`, { x: pt.x - 22, y: pt.y - 22, w: 44, h: 44 })
        this.ignoreCursor(700)
        await this.hand.call('click', { x: pt.x, y: pt.y, double: !!a.double, right: !!a.right })
        return this.after(`已点击「${a.description}」。`)
      }
      case 'delegate': {
        this.act('交给玄枢工作台')
        const task = String(a.task ?? '')
        const reply = await Promise.race([
          this.orch.handleUser(`【来自 Sky 语音】${task}`, true),
          wait(45000).then(() => '')
        ])
        return reply ? `工作台回复：${reply.slice(0, 900)}` : '已交给工作台，仍在处理中；完成后会出现在玄枢的对话和看板里。'
      }
      case 'exit_sky':
        this.exitAfterReply = true
        return '好的，回复一句告别后会退出 Sky 模式。'
      default:
        return `没有这个工具：${name}`
    }
  }

  private item(id: unknown): HandItem | undefined {
    return this.lastSnap?.items.find((i) => i.id === Number(id))
  }

  private async snapshot(): Promise<Snapshot> {
    const snap = await this.hand.call<Snapshot>('snapshot', { max: 150 }, 9000)
    this.lastSnap = snap
    return snap
  }

  /** 动作后稍等界面刷新，把新界面一并交回模型，省掉一次「再看一眼」 */
  private async after(done: string, settle = 450): Promise<string> {
    await wait(settle)
    try {
      return `${done}\n现在：${describe(await this.snapshot(), 3000)}`
    } catch {
      return done
    }
  }

  private act(action: string, rect?: SkyRect): void {
    this.toolLabels.push(action)
    this.setState({ phase: 'acting', action, rect })
  }

  // ───────── 看屏幕 ─────────
  /** 只在已授权时截屏：未授权时调用截屏会让系统中途弹出授权框 */
  private screenOk(): boolean {
    return systemPreferences.getMediaAccessStatus('screen') === 'granted'
  }

  private async capture(maxW = 1280): Promise<{ jpeg: Buffer; w: number; h: number; scale: number }> {
    if (!this.screenOk()) throw new Error('没有「屏幕录制」权限，看不了画面；请用户退出 Sky 后在设置里开启')
    const d = screen.getPrimaryDisplay()
    const w = Math.min(maxW, d.size.width)
    const h = Math.round((w * d.size.height) / d.size.width)
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: w, height: h } })
    const src = sources.find((x) => x.display_id === String(d.id)) ?? sources[0]
    if (!src || src.thumbnail.isEmpty()) throw new Error('截不到屏幕：请在系统设置里给玄枢打开「屏幕录制」权限')
    let q = 70
    let jpeg = src.thumbnail.toJPEG(q)
    while (jpeg.length > 180_000 && q > 30) jpeg = src.thumbnail.toJPEG((q -= 15))
    const size = src.thumbnail.getSize()
    return { jpeg, w: size.width, h: size.height, scale: d.size.width / size.width }
  }

  private async vision(prompt: string, img?: { jpeg: Buffer }): Promise<string> {
    const shot = img ?? (await this.capture())
    return visionAsk(this.s, shot.jpeg, prompt)
  }

  /** 让视觉模型在截图上找目标，返回屏幕坐标（逻辑像素） */
  private async locate(desc: string): Promise<{ x: number; y: number } | null> {
    const shot = await this.capture()
    const raw = await this.vision(
      `在这张截图里找到「${desc}」。只输出一行 JSON：{"x":数字,"y":数字}，表示它中心点的位置，用 0 到 1000 的相对坐标（左上角是 0,0，右下角是 1000,1000）。找不到就输出 {"x":-1,"y":-1}。`,
      shot
    )
    const m = raw.match(/"x"\s*:\s*(-?[\d.]+)\s*,\s*"y"\s*:\s*(-?[\d.]+)/)
    if (!m) return null
    const rx = Number(m[1])
    const ry = Number(m[2])
    if (rx < 0 || ry < 0) return null
    const d = screen.getPrimaryDisplay()
    return { x: Math.round((rx / 1000) * d.size.width), y: Math.round((ry / 1000) * d.size.height) }
  }

  /** 全模态模型：用户说话期间每秒送一帧画面 */
  private startFrames(): void {
    this.stopFrames()
    if (!this.screenOk()) return
    const send = (): void => {
      void this.capture(1024)
        .then((f) => this.sendWs({ type: 'input_image_buffer.append', image: f.jpeg.toString('base64') }))
        .catch(() => undefined)
    }
    send()
    this.frameTimer = setInterval(send, 1000)
  }

  private stopFrames(): void {
    if (this.frameTimer) clearInterval(this.frameTimer)
    this.frameTimer = null
  }

  // ───────── 麦克风 ─────────
  private mic(pcm: Uint8Array): void {
    if (!this.ready || !this.isActive) return
    this.sendWs({ type: 'input_audio_buffer.append', audio: Buffer.from(pcm).toString('base64') })
  }

  // ───────── 安全：不可撤销操作前等待 ─────────
  private confirmRisky(label: string, rect?: SkyRect): Promise<boolean> {
    const ms = Math.max(0, Math.min(10, Number(this.s.skyDelay) || 0)) * 1000
    if (!ms) return Promise.resolve(true)
    this.cancelCountdown('')
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => finish(true), ms)
      const finish = (go: boolean): void => {
        clearTimeout(timer)
        if (this.countdown?.done === finish) this.countdown = null
        globalShortcut.unregister('Escape')
        this.setState({ countdown: undefined, phase: go ? 'acting' : this.state.phase })
        resolve(go)
      }
      this.countdown = { done: finish }
      try {
        globalShortcut.register('Escape', () => this.cancelCountdown('你按了 Esc'))
      } catch {
        /* 被占用时就靠其它方式取消 */
      }
      this.setState({ phase: 'countdown', action: `即将${label}`, rect, countdown: { label, ms, until: Date.now() + ms } })
    })
  }

  private cancelCountdown(why: string): void {
    const c = this.countdown
    if (!c) return
    this.countdown = null
    c.done(false)
    if (why) this.setState({ phase: 'paused', action: `已取消 · ${why}`, rect: undefined })
  }

  // ───────── 接管：用户一动鼠标就停手 ─────────
  private ignoreCursor(ms: number): void {
    this.ignoreCursorUntil = Date.now() + ms
  }

  private watchCursor(): void {
    if (this.cursorTimer) clearInterval(this.cursorTimer)
    this.lastCursor = screen.getCursorScreenPoint()
    this.cursorTimer = setInterval(() => {
      const p = screen.getCursorScreenPoint()
      const last = this.lastCursor
      this.lastCursor = p
      if (!last || Date.now() < this.ignoreCursorUntil) return
      const moved = Math.hypot(p.x - last.x, p.y - last.y) > 3
      if (!moved) return
      if (this.countdown || this.inControl) this.takeover()
    }, 50)
  }

  private takeover(): void {
    this.abortSeq++
    this.inControl = false
    if (this.countdown) {
      const c = this.countdown
      this.countdown = null
      c.done(false)
    }
    if (this.responding) {
      this.sendWs({ type: 'response.cancel' })
      this.toOverlay('sky:flush')
    }
    this.setState({ phase: 'paused', action: '你接管了 · 说话即可继续', rect: undefined, countdown: undefined })
  }

  // ───────── 记录到主对话 ─────────
  private pushChat(m: ChatMessage): void {
    this.store.mutate((d) => d.messages.push(m))
    this.hooks.chat({ type: 'user', message: m })
  }

  private flushTurnToChat(): void {
    if (this.userText) this.pushChat({ id: uid(), role: 'user', content: this.userText, createdAt: Date.now(), voice: true, sky: true })
    const reply = this.replyText.trim()
    const tools = this.toolLabels.filter((t) => t !== '查看屏幕')
    if (reply || tools.length) {
      this.pushChat({ id: uid(), role: 'assistant', content: reply || '（已在屏幕上完成操作）', createdAt: Date.now(), tools: tools.length ? tools : undefined, voice: true, sky: true })
    }
    this.replyText = ''
    this.toolLabels = []
    this.userText = ''
  }
}

function rectOf(it: HandItem): SkyRect {
  return { x: it.x - it.w / 2, y: it.y - it.h / 2, w: it.w, h: it.h }
}

function prettyCombo(c: string): string {
  const map: Record<string, string> = { cmd: '⌘', shift: '⇧', alt: '⌥', option: '⌥', ctrl: '⌃', enter: '↩', return: '↩', esc: 'Esc', tab: '⇥', space: '空格', delete: '⌫', backspace: '⌫', up: '↑', down: '↓', left: '←', right: '→' }
  return c
    .split('+')
    .map((k) => map[k] ?? k.toUpperCase())
    .join('')
}
