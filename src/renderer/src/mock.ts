// 浏览器预览用的演示接口（Electron 环境下不会使用）
import type { AppState, BoardState, ChatEvent, CoderId, CoderInfo, SuperAgentAPI, GatewayState, SkyState, SubAgent, Task, TtsChunk } from '../../shared/types'

export function createMockApi(): SuperAgentAPI {
  const now = Date.now()
  const t = (id: string, projectId: string, title: string, status: Task['status'], assigneeId?: string): Task => ({
    id, projectId, title, status, assigneeId, createdAt: now, updatedAt: now
  })
  const agent = (id: string, name: string, role: string, color: string, projectId: string, status: SubAgent['status'], activity: string): SubAgent => ({
    id, name, role, color, projectId, taskIds: [], instructions: '', status, activity, files: [], tokens: 0,
    log: [{ t: now - 60000, kind: 'progress', text: activity }], createdAt: now, updatedAt: now
  })

  const state: AppState = {
    workspaceRoot: '~/Documents/玄枢',
    context: { used: 186_400, window: 1_000_000, exact: true, compacted: 0 },
    settings: {
      userName: '', deepseekKey: '', deepseekBase: 'https://api.deepseek.com', mainModel: 'deepseek-flash',
      subModel: 'deepseek-v4-pro', mainThinking: false, subThinking: true, dashscopeKey: '',
      dashscopeBase: 'https://dashscope.aliyuncs.com', dashscopeWorkspace: '', asrModel: 'qwen-audio-3.0-asr-flash',
      ttsModel: 'qwen-audio-3.0-tts-plus', ttsVoice: 'longanlingxin', autoSpeak: true, voiceFast: true, channels: {}, channelVoiceReply: true, reminderSpeak: true, contextWindow: 0, compactAt: 0.9,
      coders: {}, defaultCoder: 'auto', coderAutonomy: true,
      skyModel: 'auto', skyVoice: '', skyDelay: 3, skyVisionModel: 'qwen3.8-flash'
    },
    projects: [
      { id: 'p1', name: '品牌官网焕新', description: '以东方美学重塑品牌官网', color: 'feicui', status: 'active', createdAt: now },
      { id: 'p2', name: '新茶饮市场研究', description: '一线城市新茶饮竞争格局', color: 'hupo', status: 'active', createdAt: now },
      { id: 'p3', name: '季度复盘', description: 'Q4 经营复盘与来年规划', color: 'mulan', status: 'paused', createdAt: now }
    ],
    tasks: [
      t('t1', 'p1', '梳理品牌调性与关键词', 'done', 'a1'),
      t('t2', 'p1', '撰写首页文案', 'doing', 'a1'),
      t('t3', 'p1', '设计信息架构', 'doing', 'a2'),
      t('t4', 'p1', '输出视觉规范', 'todo'),
      t('t5', 'p2', '收集头部品牌门店数据', 'done', 'a3'),
      t('t6', 'p2', '分析价格带与客群', 'doing', 'a3'),
      { ...t('t7', 'p2', '形成竞争格局报告', 'todo', 'a4'), note: '观澜已交付，但缺少华南门店数据，此项未完成' },
      t('t8', 'p3', '整理季度核心指标', 'todo')
    ],
    agents: [
      agent('a1', '文枢', '品牌文案', 'feicui', 'p1', 'working', '撰写 · 首页主标语第三稿'),
      agent('a2', '织锦', '信息架构师', 'mulan', 'p1', 'thinking', '推敲导航层级'),
      agent('a3', '析微', '市场研究员', 'hupo', 'p2', 'working', '比对二十家门店价格带'),
      agent('a4', '观澜', '行业分析师', 'jibai', 'p2', 'done', '已交付')
    ],
    reminders: [
      { id: 'r1', text: '该给张总回电话了', at: Date.now() + 3 * 3600_000, repeat: 'none', kind: 'remind', createdAt: Date.now() },
      { id: 'r2', text: '整理昨天各项目的进展，写一份早报', at: Date.now() + 20 * 3600_000, repeat: 'weekdays', kind: 'task', via: { channel: 'feishu', chat: 'oc', name: '小刘' }, createdAt: Date.now() }
    ],
    messages: [
      { id: 'm1', role: 'user', content: '帮我把官网改版的事推进一下，要有东方气质。', createdAt: now - 300000 },
      {
        id: 'm2', role: 'assistant', createdAt: now - 290000,
        tools: ['建立项目 · 品牌官网焕新', '添加 4 项待办 · 品牌官网焕新', '派出 文枢 · 品牌文案', '派出 织锦 · 信息架构师'],
        content: '已经安排好了。我建立了「品牌官网焕新」项目，拆成四项待办：\n\n- 梳理品牌调性\n- 首页文案\n- 信息架构\n- 视觉规范\n\n**文枢**负责文案，**织锦**负责信息架构，有进展我会第一时间告诉你。'
      },
      { id: 'm3', role: 'note', content: '观澜（行业分析师）完成了工作，交付《新茶饮竞争格局初探.md》。', createdAt: now - 60000, color: 'jibai' }
    ]
  }

  const boardCbs = new Set<(b: BoardState) => void>()
  const chatCbs = new Set<(e: ChatEvent) => void>()
  const pushBoard = (): void => boardCbs.forEach((cb) => cb({ projects: [...state.projects], tasks: [...state.tasks], agents: state.agents.map((a) => ({ ...a })), reminders: [...state.reminders] }))
  const lines: Record<string, string[]> = {
    a1: ['撰写 · 首页主标语第三稿', '推敲「静水流深」的语感', '写入《首页文案.md》', '润色品牌故事段落'],
    a2: ['推敲导航层级', '绘制站点地图', '对照竞品信息结构', '撰写 · 产品页模块说明'],
    a3: ['比对二十家门店价格带', '归纳客群画像', '撰写 · 价格带分析', '整理门店分布数据']
  }
  setInterval(() => {
    for (const a of state.agents) {
      const l = lines[a.id]
      if (!l || Math.random() < 0.5) continue
      a.activity = l[Math.floor(Math.random() * l.length)]
      a.status = Math.random() < 0.35 ? 'thinking' : 'working'
      a.log = [...a.log, { t: Date.now(), kind: 'progress' as const, text: a.activity }].slice(-30)
    }
    pushBoard()
  }, 2600)

  const logCbs = new Set<(e: { id: CoderId; line: string }) => void>()
  const mk = (id: CoderId, name: string, vendor: string, desc: string, extra: Partial<CoderInfo>): CoderInfo => ({
    id, name, vendor, desc, installed: false, appOnly: false, auth: 'missing', authLabel: '未认证',
    installCmd: id === 'codex' ? 'npm install -g @openai/codex' : id === 'opencode' ? 'npm install -g opencode-ai' : 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    authCmd: '', docs: '', ...extra
  })
  const coders: CoderInfo[] = [
    mk('claude', 'Claude Code', 'Anthropic', '综合能力最强：复杂工程、跨文件重构、排查疑难问题', { installed: true, version: '2.1.326', path: '~/.local/bin/claude', auth: 'ok', authLabel: '已通过本机配置（CC Switch）' }),
    mk('codex', 'Codex', 'OpenAI', '严谨细致：按需求实现功能、修复缺陷、代码审查', {}),
    mk('opencode', 'OpenCode', '开源 · SST', '开源免费，可接入任意模型（包括国产模型）', { authLabel: '未配置模型服务' }),
    mk('antigravity', 'Antigravity', 'Google', 'Gemini 驱动：擅长前端界面、网页与多模态任务', { appOnly: true, auth: 'unknown', authLabel: '首次运行时登录 Google 账号' })
  ]
  state.agents.push({ ...agent('a5', '匠心', 'Claude Code 工程师', 'tianshuibi', 'p1', 'working', '运行 · npm run build'), engine: 'claude', cwd: '~/code/brand-site' })
  state.agents.at(-1)!.log.push(
    { t: now - 40000, kind: 'tool', text: '运行 · pwd && ls -la && echo "---counts---" && echo "top-level entries: $(ls -A | wc -l)" && find . -type f | wc -l' },
    { t: now - 30000, kind: 'tool', text: '运行 · for d in */ .github .miniq .vscode; do printf "%-18s files=%s\\n" "$d" "$(find "$d" -type f | wc -l)"; done' },
    { t: now - 20000, kind: 'done', text: '提交成果 · 完成 1 项' }
  )

  const reply = '好的。我会先让析微把价格带分析收尾，再请观澜在此基础上形成完整的竞争格局报告，预计今晚可以给你初稿。'

  const ttsCbs = new Set<(c: TtsChunk) => void>()
  const gwCbs = new Set<(s: GatewayState) => void>()
  state.settings.channels = {
    feishu: { enabled: true, policy: 'pairing', allow: [{ id: 'ou_7d2f9a', name: '用户 7d2f9a', addedAt: Date.now() - 86400000 }], creds: { appId: 'cli_a1b2c3d4e5', appSecret: '••••••••' } }
  }
  const gw: GatewayState = {
    get channels() {
      return state.settings.channels
    },
    status: { feishu: { state: 'online', detail: '已连接（长连接）' } },
    pending: [{ channel: 'feishu', senderId: 'ou_91c0e4', chatId: 'oc_1', name: '用户 91c0e4', code: 'K7QX2M', text: '帮我看看今天的待办', at: Date.now() - 60000 }]
  }
  const gwEmit = (): void => gwCbs.forEach((cb) => cb(structuredClone(gw)))
  return {
    getState: async () => structuredClone(state),
    onBoard: (cb) => (boardCbs.add(cb), () => boardCbs.delete(cb)),
    onChat: (cb) => (chatCbs.add(cb), () => chatCbs.delete(cb)),
    saveSettings: async (p) => Object.assign(state.settings, p),
    send: async (text) => {
      const id = 'r' + Date.now()
      const emit = (e: ChatEvent): void => chatCbs.forEach((cb) => cb(e))
      emit({ type: 'start', id })
      emit({ type: 'thinking', id, active: true })
      await new Promise((r) => setTimeout(r, 1400))
      emit({ type: 'thinking', id, active: false })
      emit({ type: 'tool', id, label: '查看 析微 的成果' })
      let out = ''
      for (const ch of reply) {
        out += ch
        emit({ type: 'delta', id, text: ch })
        await new Promise((r) => setTimeout(r, 35))
      }
      emit({ type: 'done', id, message: { id, role: 'assistant', content: out, createdAt: Date.now(), tools: ['查看 析微 的成果'] } })
      void text
    },
    stop: async () => {},
    clearChat: async () => {},
    compactNow: async () => {
      chatCbs.forEach((cb) => cb({ type: 'context', info: { used: 186_400, window: 1_000_000, exact: true, compacted: 0, compacting: true } }))
      await new Promise((r) => setTimeout(r, 1200))
      chatCbs.forEach((cb) => cb({ type: 'context', info: { used: 21_300, window: 1_000_000, exact: false, compacted: 42 } }))
    },
    asr: async () => '',
    tts: async () => null,
    ttsStream: async (reqId: string) => {
      setTimeout(() => ttsCbs.forEach((cb) => cb({ reqId, done: true, error: 'nokey' })), 30)
    },
    ttsCancel: async () => undefined,
    onTtsChunk: (cb) => (ttsCbs.add(cb), () => ttsCbs.delete(cb)),
    testDeepseek: async () => ({ ok: false, detail: '浏览器预览模式' }),
    testDashscope: async () => ({ ok: false, detail: '浏览器预览模式' }),
    requestMic: async () => true,
    openWorkspace: async () => {},
    openFile: async () => {},
    setTaskStatus: async (id, status) => {
      const task = state.tasks.find((x) => x.id === id)
      if (task) task.status = status
      pushBoard()
    },
    deleteProject: async () => {},
    stopAgent: async () => {},
    removeAgent: async () => {},
    openPath: async () => {},
    continueAgent: async (id) => {
      const a = state.agents.find((x) => x.id === id)
      if (a) Object.assign(a, { status: 'thinking', activity: '领会追加指令', runs: (a.runs ?? 1) + 1 })
      pushBoard()
      return { ok: true, detail: '已开始新一轮（演示）' }
    },
    addTask: async (projectId, title) => {
      state.tasks.push({ id: 't' + Date.now(), projectId, title, status: 'todo', createdAt: Date.now(), updatedAt: Date.now() })
      pushBoard()
    },
    updateTask: async (id, patch) => {
      const t = state.tasks.find((x) => x.id === id)
      if (t) Object.assign(t, patch, patch.status ? { note: undefined } : {})
      pushBoard()
    },
    deleteTask: async (id) => {
      state.tasks = state.tasks.filter((x) => x.id !== id)
      pushBoard()
    },
    updateProject: async (id, patch) => {
      const p = state.projects.find((x) => x.id === id)
      if (p) Object.assign(p, patch)
      pushBoard()
    },
    detectCoders: async () => coders,
    installCoder: async (id) => {
      for (const line of ['$ ' + coders.find((c) => c.id === id)!.installCmd, 'added 1 package in 3s', '安装完成']) {
        await new Promise((r) => setTimeout(r, 500))
        logCbs.forEach((cb) => cb({ id, line }))
      }
      const c = coders.find((c) => c.id === id)!
      Object.assign(c, { installed: true, appOnly: false, version: '1.0.0', path: '~/.local/bin/' + id })
      return { ok: true, detail: '安装完成（演示）' }
    },
    onInstallLog: (cb) => (logCbs.add(cb), () => logCbs.delete(cb)),
    authCoder: async () => {},
    testCoder: async () => ({ ok: true, detail: '连通正常（演示）' }),
    openCCSwitch: async () => true,
    gatewayState: async () => structuredClone(gw),
    onGateway: (cb) => (gwCbs.add(cb), () => gwCbs.delete(cb)),
    saveChannel: async (id, cfg) => {
      state.settings.channels = { ...state.settings.channels, [id]: cfg }
      gw.status[id] = cfg.enabled ? { state: 'connecting', detail: '正在连接…' } : { state: 'off', detail: '未启用' }
      gwEmit()
      if (cfg.enabled) setTimeout(() => ((gw.status[id] = { state: 'online', detail: '已连接（长连接）' }), gwEmit()), 900)
    },
    approveContact: async (id, sender, ok) => {
      const p = gw.pending.find((x) => x.channel === id && x.senderId === sender)
      gw.pending = gw.pending.filter((x) => x !== p)
      const c = state.settings.channels[id]
      if (ok && p && c) c.allow = [...c.allow, { id: sender, name: p.name, addedAt: Date.now() }]
      gwEmit()
    },
    removeContact: async (id, sender) => {
      const c = state.settings.channels[id]
      if (c) c.allow = c.allow.filter((x) => x.id !== sender)
      gwEmit()
    },
    weixinLogin: async () => {
      gw.weixinLogin = { stage: 'qr', detail: '请用手机微信扫码', qr: MOCK_QR }
      gwEmit()
    },
    weixinPin: async () => undefined,
    weixinLogout: async () => {
      gw.weixinLogin = undefined
      state.settings.channels.weixin = { enabled: false, policy: 'pairing', allow: [], creds: {} }
      gw.status.weixin = { state: 'off', detail: '未启用' }
      gwEmit()
    },
    // ── Sky 模式（预览：循环演示各个阶段） ──
    skyPermissions: async () => ({ accessibility: true, screen: false, microphone: true }),
    skyOpenPermission: async () => undefined,
    skyStart: async () => ({ ok: true }),
    skyStop: async () => undefined,
    onSkyActive: () => () => undefined,
    cancelReminder: async (id) => {
      state.reminders = state.reminders.filter((r) => r.id !== id)
      pushBoard()
    },
    onReminder: () => () => undefined,
    skyScreen: async () => ({ w: 1470, h: 956, menubar: 33, notch: { width: 179, height: 32 } }),
    onSkyState: (cb) => {
      const demo = SKY_DEMO
      let i = 0
      const step = (): void => {
        const st = demo[i % demo.length]
        cb(st.countdown ? { ...st, countdown: { ...st.countdown, until: Date.now() + st.countdown.ms } } : st)
        i++
      }
      // 预览时可用 ?sky=序号 固定在某个阶段
      const fixed = new URLSearchParams(location.search).get('sky')
      if (fixed !== null) i = Number(fixed)
      step()
      if (fixed !== null) return () => undefined
      const t = setInterval(step, 2600)
      return () => clearInterval(t)
    },
    onSkyAudio: () => () => undefined,
    onSkyFlush: () => () => undefined,
    skyMic: () => undefined,
    skyCancel: () => undefined,
    skyHover: () => undefined
  }
}

const MOCK_QR =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21" shape-rendering="crispEdges"><rect width="21" height="21" fill="#fff"/>' +
      Array.from({ length: 160 }, (_, i) => `<rect x="${(i * 7) % 21}" y="${Math.floor((i * 13) / 21) % 21}" width="1" height="1"/>`).join('') +
      '<rect x="0" y="0" width="7" height="7" fill="none" stroke="#000"/><rect x="14" y="0" width="7" height="7" fill="none" stroke="#000"/><rect x="0" y="14" width="7" height="7" fill="none" stroke="#000"/></svg>'
  )

const SKY_DEMO: SkyState[] = [
  { phase: 'listening', model: 'qwen-audio-3.0-realtime-plus' },
  { phase: 'hearing', user: '帮我在微信里给张三发一句晚上七点见' },
  { phase: 'thinking', user: '帮我在微信里给张三发一句晚上七点见' },
  { phase: 'acting', user: '帮我在微信里给张三发一句晚上七点见', action: '打开「微信」', rect: { x: 640, y: 420, w: 190, h: 44 } },
  { phase: 'acting', user: '帮我在微信里给张三发一句晚上七点见', action: '点击「张三」', rect: { x: 180, y: 300, w: 250, h: 62 } },
  { phase: 'countdown', user: '帮我在微信里给张三发一句晚上七点见', action: '即将发送「晚上七点见」', rect: { x: 980, y: 860, w: 70, h: 30 }, countdown: { label: '发送「晚上七点见」', ms: 3000, until: 0 } },
  { phase: 'speaking', reply: '发好了，告诉张三晚上七点见。' },
  { phase: 'paused', action: '你接管了 · 说话即可继续' }
]
