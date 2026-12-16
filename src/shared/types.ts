// 玄枢 · 共享类型（主进程 / 渲染进程共用）

export type ProjectStatus = 'active' | 'paused' | 'done'
export type TaskStatus = 'todo' | 'doing' | 'done'
export type AgentStatus = 'idle' | 'thinking' | 'working' | 'done' | 'error' | 'stopped'

// ───────── 编程智能体（外部命令行工具） ─────────
export type CoderId = 'claude' | 'codex' | 'opencode' | 'antigravity'

export interface CoderPref {
  enabled: boolean
  model: string
  /** 仅 Claude Code：native = 跟随本机配置（登录 / CC Switch）；deepseek = 使用 DeepSeek 接口 */
  source?: 'native' | 'deepseek'
}

export interface CoderInfo {
  id: CoderId
  name: string
  vendor: string
  desc: string
  installed: boolean
  appOnly: boolean
  path?: string
  version?: string
  auth: 'ok' | 'missing' | 'unknown'
  authLabel: string
  installCmd: string
  authCmd: string
  docs: string
}

export interface CoderTest {
  ok: boolean
  detail: string
}

export interface Settings {
  userName: string
  // DeepSeek · 主对话与子智能体
  deepseekKey: string
  deepseekBase: string
  mainModel: string
  subModel: string
  mainThinking: boolean
  subThinking: boolean
  // 阿里云百炼 · 语音识别与语音合成
  dashscopeKey: string
  dashscopeBase: string
  dashscopeWorkspace: string
  asrModel: string
  ttsModel: string
  ttsVoice: string
  autoSpeak: boolean
  /** 语音对话时跳过深度思考，回应更快 */
  voiceFast: boolean
  /** 上下文窗口（tokens），0 表示按模型自动（DeepSeek 官方：1M） */
  contextWindow: number
  /** 上下文用到这个比例时自动压缩早期对话 */
  compactAt: number
  /** 消息渠道（飞书 / 钉钉 / 企业微信 / 微信） */
  channels: Partial<Record<ChannelId, ChannelConfig>>
  /** 到点提醒时用语音播报（桌面） */
  reminderSpeak: boolean
  /** 对方发语音时附带语音回复（渠道支持时） */
  channelVoiceReply: boolean
  // 编程智能体
  coders: Partial<Record<CoderId, CoderPref>>
  defaultCoder: CoderId | 'auto'
  coderAutonomy: boolean
  // Sky 模式（语音操控电脑）
  /** 实时语音模型：auto 时按 Key 类型自动选择 */
  skyModel: string
  /** 实时模型的音色，留空则沿用语音合成音色 */
  skyVoice: string
  /** 发送、删除等不可撤销操作前的等待秒数 */
  skyDelay: number
  /** 看屏幕用的视觉模型 */
  skyVisionModel: string
}

export interface Project {
  id: string
  name: string
  description: string
  color: string
  status: ProjectStatus
  /** 已提示过收尾（有新待办时重置） */
  closurePrompted?: boolean
  createdAt: number
}

export interface Task {
  id: string
  projectId: string
  title: string
  detail?: string
  status: TaskStatus
  assigneeId?: string
  /** 被退回或未完成的原因 */
  note?: string
  createdAt: number
  updatedAt: number
}

export interface AgentLog {
  t: number
  kind: 'think' | 'tool' | 'progress' | 'file' | 'done' | 'error'
  text: string
}

export interface SubAgent {
  id: string
  name: string
  role: string
  color: string
  projectId?: string
  taskIds: string[]
  instructions: string
  status: AgentStatus
  activity: string
  log: AgentLog[]
  files: string[]
  output?: string
  tokens: number
  /** 由外部编程智能体执行时的引擎与工作目录 */
  engine?: CoderId
  cwd?: string
  /** 编程智能体的会话 id，用于继续工作 */
  sessionId?: string
  /** 已运行轮次（每次追加指令 +1） */
  runs?: number
  /** 只读任务：只查看、分析，不改动文件 */
  readonly?: boolean
  /** 从哪个聊天派出，完成后把结果回报过去 */
  origin?: ChatVia
  createdAt: number
  updatedAt: number
}

export interface ChatMessage {
  /** 来自消息渠道的对话 */
  via?: ChatVia
  id: string
  role: 'user' | 'assistant' | 'note'
  content: string
  createdAt: number
  tools?: string[]
  color?: string
  voice?: boolean
  error?: boolean
  /** 在 Sky 模式下产生的对话 */
  sky?: boolean
}

export type ReminderRepeat = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'hourly'

/** 定时提醒 / 定时任务 */
export interface Reminder {
  id: string
  /** 提醒内容，或到点要执行的任务描述 */
  text: string
  /** 下次触发时间（ms） */
  at: number
  repeat: ReminderRepeat
  /** remind：到点提醒；task：到点让玄枢执行这件事并汇报结果 */
  kind: 'remind' | 'task'
  /** 在哪个聊天里设的，到点就发回那里；空 = 桌面 */
  via?: ChatVia
  createdAt: number
  /** 上次触发时间 */
  firedAt?: number
}

export interface BoardState {
  projects: Project[]
  tasks: Task[]
  agents: SubAgent[]
  reminders: Reminder[]
}

export interface ContextInfo {
  /** 当前主对话上下文占用（tokens） */
  used: number
  window: number
  /** 是否为官方实测值（否则为估算） */
  exact: boolean
  /** 已压缩的早期消息条数 */
  compacted: number
  compacting?: boolean
}

export interface AppState extends BoardState {
  settings: Settings
  context: ContextInfo
  messages: ChatMessage[]
  workspaceRoot: string
}

export type ChatEvent =
  | { type: 'user'; message: ChatMessage }
  | { type: 'context'; info: ContextInfo }
  | { type: 'start'; id: string; external?: boolean }
  | { type: 'delta'; id: string; text: string }
  | { type: 'thinking'; id: string; active: boolean }
  | { type: 'tool'; id: string; label: string }
  | { type: 'done'; id: string; message: ChatMessage }
  | { type: 'error'; id: string; error: string }
  | { type: 'note'; message: ChatMessage }

export interface TestResult {
  ok: boolean
  detail: string
}

export interface SuperAgentAPI {
  getState(): Promise<AppState>
  onBoard(cb: (s: BoardState) => void): () => void
  onChat(cb: (e: ChatEvent) => void): () => void
  saveSettings(patch: Partial<Settings>): Promise<Settings>
  send(text: string, opts: { voice: boolean }): Promise<void>
  stop(): Promise<void>
  clearChat(): Promise<void>
  /** 立即压缩早期对话 */
  compactNow(): Promise<void>
  asr(wavBase64: string): Promise<string>
  tts(text: string): Promise<Uint8Array | null>
  /** 流式合成：片段经 onTtsChunk 推送 */
  ttsStream(reqId: string, text: string): Promise<void>
  ttsCancel(): Promise<void>
  /** 消息渠道 */
  gatewayState(): Promise<GatewayState>
  onGateway(cb: (s: GatewayState) => void): () => void
  saveChannel(id: ChannelId, cfg: ChannelConfig): Promise<void>
  approveContact(id: ChannelId, senderId: string, ok: boolean): Promise<void>
  removeContact(id: ChannelId, senderId: string): Promise<void>
  weixinLogin(): Promise<void>
  weixinPin(code: string): Promise<void>
  weixinLogout(): Promise<void>
  /** Sky 模式 */
  skyPermissions(): Promise<SkyPermissions>
  skyOpenPermission(kind: keyof SkyPermissions): Promise<void>
  skyStart(): Promise<{ ok: boolean; error?: string }>
  skyStop(): Promise<void>
  onSkyActive(cb: (active: boolean) => void): () => void
  cancelReminder(id: string): Promise<void>
  onReminder(cb: (text: string) => void): () => void
  /** 叠加层专用 */
  skyScreen(): Promise<SkyScreen>
  onSkyState(cb: (s: SkyState) => void): () => void
  onSkyAudio(cb: (pcm: Uint8Array) => void): () => void
  onSkyFlush(cb: () => void): () => void
  skyMic(pcm: Uint8Array): void
  skyCancel(): void
  skyHover(inside: boolean): void
  onTtsChunk(cb: (c: TtsChunk) => void): () => void
  testDeepseek(): Promise<TestResult>
  testDashscope(): Promise<TestResult>
  requestMic(): Promise<boolean>
  openWorkspace(projectId?: string): Promise<void>
  openFile(projectId: string, file: string): Promise<void>
  setTaskStatus(taskId: string, status: TaskStatus): Promise<void>
  deleteProject(projectId: string): Promise<void>
  stopAgent(agentId: string): Promise<void>
  removeAgent(agentId: string): Promise<void>
  openPath(path: string): Promise<void>
  continueAgent(agentId: string, instructions: string): Promise<{ ok: boolean; detail: string }>
  addTask(projectId: string, title: string): Promise<void>
  updateTask(taskId: string, patch: { title?: string; status?: TaskStatus }): Promise<void>
  deleteTask(taskId: string): Promise<void>
  updateProject(projectId: string, patch: { name?: string; status?: ProjectStatus }): Promise<void>
  detectCoders(): Promise<CoderInfo[]>
  installCoder(id: CoderId): Promise<CoderTest>
  onInstallLog(cb: (e: { id: CoderId; line: string }) => void): () => void
  authCoder(id: CoderId): Promise<void>
  testCoder(id: CoderId): Promise<CoderTest>
  openCCSwitch(): Promise<boolean>
}

export interface TtsChunk {
  reqId: string
  bytes?: Uint8Array
  kind?: 'pcm' | 'encoded'
  done?: boolean
  error?: string
}

export type ChannelId = 'feishu' | 'dingtalk' | 'wecom' | 'weixin'

export interface Contact {
  id: string
  name: string
  addedAt: number
}

export interface ChannelConfig {
  enabled: boolean
  /** pairing：陌生人需主人批准；open：任何能找到机器人的人都可使用 */
  policy: 'pairing' | 'open'
  allow: Contact[]
  /** 凭据：飞书 appId/appSecret；钉钉 clientId/clientSecret；企业微信 botId/secret；微信 token/baseUrl/botId/userId */
  creds: Record<string, string>
}

export interface ChatVia {
  channel: ChannelId
  chat: string
  name: string
}

export interface PendingContact {
  channel: ChannelId
  senderId: string
  chatId: string
  name: string
  code: string
  text: string
  at: number
}

export interface ChannelStatus {
  state: 'off' | 'connecting' | 'online' | 'error'
  detail: string
}

export interface GatewayState {
  status: Partial<Record<ChannelId, ChannelStatus>>
  /** 当前各渠道配置（微信令牌已隐去） */
  channels: Partial<Record<ChannelId, ChannelConfig>>
  pending: PendingContact[]
  weixinLogin?: { qr?: string; stage: 'qr' | 'scanned' | 'pin' | 'done' | 'error'; detail: string }
}

// ───────── Sky 模式 ─────────
export type SkyPhase = 'off' | 'connecting' | 'listening' | 'hearing' | 'thinking' | 'acting' | 'speaking' | 'countdown' | 'paused' | 'error'

export interface SkyRect {
  x: number
  y: number
  w: number
  h: number
}

export interface SkyState {
  phase: SkyPhase
  /** 用户刚说的话（实时转写） */
  user?: string
  /** 玄枢的回复（实时字幕） */
  reply?: string
  /** 当前动作的说明，如「点击「发送」」 */
  action?: string
  /** 当前动作在屏幕上的位置（逻辑像素，左上角为原点） */
  rect?: SkyRect
  /** 不可撤销操作的倒计时 */
  countdown?: { label: string; ms: number; until: number }
  /** 出错说明 */
  error?: string
  /** 正在使用的模型 */
  model?: string
}

export interface SkyScreen {
  w: number
  h: number
  menubar: number
  notch: { width: number; height: number }
}

export interface SkyPermissions {
  accessibility: boolean
  screen: boolean
  microphone: boolean
}
