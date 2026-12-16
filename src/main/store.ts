import { app } from 'electron'
import { EventEmitter } from 'events'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import { contextWindow } from './context'
import type { AppState, BoardState, ChatMessage, ContextInfo, Project, Reminder, Settings, SubAgent, Task } from '../shared/types'

export const DEFAULT_SETTINGS: Settings = {
  userName: '',
  deepseekKey: '',
  deepseekBase: 'https://api.deepseek.com',
  // deepseek-flash 始终指向 DeepSeek 最新的 Flash 版本（当前为 V4.1-Flash-1214）
  mainModel: 'deepseek-flash',
  // 子智能体使用能力最强的 V4-Pro，并开启深度思考
  subModel: 'deepseek-v4-pro',
  mainThinking: false,
  subThinking: true,
  dashscopeKey: '',
  dashscopeBase: 'https://dashscope.aliyuncs.com',
  dashscopeWorkspace: '',
  // Qwen-Audio 3.0：方言与口音识别更强；合成音色更自然
  asrModel: 'qwen-audio-3.0-asr-flash',
  ttsModel: 'qwen-audio-3.0-tts-plus',
  ttsVoice: 'longanlingxin',
  autoSpeak: true,
  voiceFast: true,
  channels: {},
  channelVoiceReply: true,
  reminderSpeak: true,
  contextWindow: 0,
  compactAt: 0.9,
  coders: {},
  defaultCoder: 'auto',
  coderAutonomy: true,
  skyModel: 'auto',
  skyVoice: '',
  skyDelay: 3,
  skyVisionModel: 'qwen3.8-flash'
}

interface Data {
  settings: Settings
  projects: Project[]
  tasks: Task[]
  agents: SubAgent[]
  messages: ChatMessage[]
  reminders: Reminder[]
  /** 普通子智能体的对话记录（用于继续工作），不随看板广播 */
  agentHistory: Record<string, any[]>
  /** 主对话的早期摘要：createdAt ≤ upTo 的消息已被压缩进 summary */
  memory: Memory
}

export interface Memory {
  summary: string
  upTo: number
  count: number
  /** 最近一次请求的输入 token（官方计量） */
  lastPrompt: number
}

export const emptyMemory = (): Memory => ({ summary: '', upTo: 0, count: 0, lastPrompt: 0 })

export const uid = (): string => randomUUID().replace(/-/g, '').slice(0, 8)

export class Store extends EventEmitter {
  data: Data
  private file: string
  private saveTimer: NodeJS.Timeout | null = null
  private boardTimer: NodeJS.Timeout | null = null

  constructor() {
    super()
    const dir = app.getPath('userData')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    this.file = join(dir, 'xuanshu.json')
    this.data = this.load()
  }

  get workspaceRoot(): string {
    // 自测时可指向临时目录，避免写进用户的工作区
    return process.env['XS_WORKSPACE'] || join(app.getPath('documents'), '玄枢')
  }

  private load(): Data {
    const empty: Data = { settings: { ...DEFAULT_SETTINGS }, projects: [], tasks: [], agents: [], messages: [], reminders: [], agentHistory: {}, memory: emptyMemory() }
    try {
      if (!existsSync(this.file)) return empty
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<Data>
      const data: Data = {
        settings: { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) },
        projects: raw.projects ?? [],
        tasks: raw.tasks ?? [],
        agents: raw.agents ?? [],
        messages: raw.messages ?? [],
        reminders: raw.reminders ?? [],
        agentHistory: raw.agentHistory ?? {},
        memory: { ...emptyMemory(), ...(raw.memory ?? {}) }
      }
      // 迁移：仍是旧默认语音模型（qwen3 系列）的，升级为 Qwen-Audio 3.0
      const st = data.settings
      if (st.asrModel === 'qwen3-asr-flash') st.asrModel = DEFAULT_SETTINGS.asrModel
      if (st.ttsModel === 'qwen3-tts-flash' && st.ttsVoice === 'Cherry') {
        st.ttsModel = DEFAULT_SETTINGS.ttsModel
        st.ttsVoice = DEFAULT_SETTINGS.ttsVoice
      }
      // 应用重启后，未完成的子智能体视为中断
      for (const a of data.agents) {
        if (a.status === 'thinking' || a.status === 'working') {
          a.status = 'stopped'
          a.activity = '应用重启，工作已中断'
          for (const t of data.tasks) {
            if (t.assigneeId === a.id && t.status === 'doing') {
              t.status = 'todo'
              t.note = `${a.name} 的工作因应用重启中断`
            }
          }
        }
      }
      return data
    } catch (e) {
      console.error('[store] load failed', e)
      return empty
    }
  }

  snapshot(): AppState {
    return {
      settings: this.data.settings,
      projects: this.data.projects,
      tasks: this.data.tasks,
      agents: this.data.agents,
      reminders: this.data.reminders,
      messages: this.data.messages,
      workspaceRoot: this.workspaceRoot,
      context: this.contextInfo()
    }
  }

  contextInfo(): ContextInfo {
    const m = this.data.memory
    return { used: m.lastPrompt, window: contextWindow(this.data.settings, this.data.settings.mainModel), exact: m.lastPrompt > 0, compacted: m.count }
  }

  board(): BoardState {
    return { projects: this.data.projects, tasks: this.data.tasks, agents: this.data.agents, reminders: this.data.reminders }
  }

  /** 修改数据：自动持久化，并以节流方式广播看板变化 */
  mutate(fn: (d: Data) => void): void {
    fn(this.data)
    this.scheduleSave()
    if (!this.boardTimer) {
      this.boardTimer = setTimeout(() => {
        this.boardTimer = null
        this.emit('board', this.board())
      }, 120)
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.flush()
    }, 400)
  }

  flush(): void {
    try {
      const tmp = this.file + '.tmp'
      writeFileSync(tmp, JSON.stringify(this.data, null, 1))
      renameSync(tmp, this.file)
    } catch (e) {
      console.error('[store] save failed', e)
    }
  }
}
