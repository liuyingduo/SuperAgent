/**
 * 消息网关：把飞书 / 钉钉 / 企业微信 / 微信接入玄枢的主对话。
 * - 所有渠道共用同一个大脑与看板；渠道消息排队进入主对话，回复原路发回。
 * - 陌生人默认需要主人在设置里批准（配对码），因为玄枢能读文件、调度编程智能体。
 * - 渠道里派出的子智能体完成后，结果自动回报到该聊天。
 */
import { EventEmitter } from 'events'
import { unlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import QRCode from 'qrcode'
import { ttsOpus } from '../voice'
import { MediaPipeline, outFile } from './media'
import type { Store } from '../store'
import type { Orchestrator } from '../orchestrator'
import type { ChannelConfig, ChannelId, ChannelStatus, ChatVia, GatewayState, PendingContact } from '../../shared/types'
import type { Adapter, Inbound } from './types'
import { FeishuAdapter } from './feishu'
import { DingtalkAdapter } from './dingtalk'
import { WecomAdapter } from './wecom'
import { WeixinAdapter, weixinLogin } from './weixin'

export const CHANNELS: ChannelId[] = ['weixin', 'feishu', 'dingtalk', 'wecom']
const PAIR_TTL = 60 * 60 * 1000

function makeAdapter(id: ChannelId): Adapter {
  switch (id) {
    case 'feishu':
      return new FeishuAdapter()
    case 'dingtalk':
      return new DingtalkAdapter()
    case 'wecom':
      return new WecomAdapter()
    case 'weixin':
      return new WeixinAdapter()
  }
}

function code(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let s = ''
  for (let i = 0; i < 6; i++) s += abc[Math.floor(Math.random() * abc.length)]
  return s
}

export class Gateway extends EventEmitter {
  private adapters = new Map<ChannelId, Adapter>()
  private status: Partial<Record<ChannelId, ChannelStatus>> = {}
  private pending: PendingContact[] = []
  private seen = new Map<string, number>()
  private login: GatewayState['weixinLogin']
  private loginAbort: AbortController | null = null
  private pinWaiter: ((v: string) => void) | null = null
  private media: MediaPipeline

  constructor(
    private store: Store,
    private orch: Orchestrator
  ) {
    super()
    this.media = new MediaPipeline(
      () => store.data.settings,
      () => store.workspaceRoot
    )
    orch.onOriginNote = (via, text, files) => void this.notify(via, text, files)
    orch.onSendFile = (via, path) => this.sendFile(via, path)
  }

  private cfg(id: ChannelId): ChannelConfig {
    return this.store.data.settings.channels?.[id] ?? { enabled: false, policy: 'pairing', allow: [], creds: {} }
  }

  private patchCfg(id: ChannelId, fn: (c: ChannelConfig) => void): void {
    this.store.mutate((d) => {
      const all = { ...(d.settings.channels ?? {}) }
      const c: ChannelConfig = structuredClone(all[id] ?? { enabled: false, policy: 'pairing', allow: [], creds: {} })
      fn(c)
      all[id] = c
      d.settings = { ...d.settings, channels: all }
    })
    this.broadcast()
  }

  state(): GatewayState {
    const now = Date.now()
    this.pending = this.pending.filter((p) => now - p.at < PAIR_TTL)
    const channels = structuredClone(this.store.data.settings.channels ?? {})
    const wx = channels.weixin
    if (wx) wx.creds = { bound: wx.creds.token ? '1' : '', userId: wx.creds.userId ?? '' }
    return { status: { ...this.status }, channels, pending: [...this.pending], weixinLogin: this.login }
  }

  private broadcast(): void {
    this.emit('state', this.state())
  }

  private setStatus(id: ChannelId, s: ChannelStatus): void {
    this.status[id] = s
    this.broadcast()
  }

  async startAll(): Promise<void> {
    for (const id of CHANNELS) if (this.cfg(id).enabled) await this.restart(id)
  }

  async stopAll(): Promise<void> {
    this.loginAbort?.abort()
    await Promise.all([...this.adapters.values()].map((a) => a.stop().catch(() => undefined)))
    this.adapters.clear()
  }

  async restart(id: ChannelId): Promise<void> {
    const old = this.adapters.get(id)
    if (old) {
      this.adapters.delete(id)
      await old.stop().catch(() => undefined)
    }
    const c = this.cfg(id)
    if (!c.enabled) {
      this.setStatus(id, { state: 'off', detail: '未启用' })
      return
    }
    const a = makeAdapter(id)
    if (a instanceof WeixinAdapter) {
      let t: NodeJS.Timeout | null = null
      a.onCursor = (cursor) => {
        // 游标频繁变化，合并写入
        if (t) clearTimeout(t)
        t = setTimeout(() => this.patchCfg('weixin', (x) => (x.creds.cursor = cursor)), 1500)
      }
    }
    this.adapters.set(id, a)
    this.setStatus(id, { state: 'connecting', detail: '正在连接…' })
    try {
      await a.start(c.creds, {
        onMessage: (m) => void this.inbound(id, m),
        onStatus: (s) => this.adapters.get(id) === a && this.setStatus(id, s),
        log: (msg) => console.warn(`[gateway:${id}]`, msg)
      })
    } catch (e: any) {
      if (this.adapters.get(id) === a) {
        this.adapters.delete(id)
        this.setStatus(id, { state: 'error', detail: e?.message ?? String(e) })
      }
      await a.stop().catch(() => undefined)
    }
  }

  async save(id: ChannelId, cfg: ChannelConfig): Promise<void> {
    this.patchCfg(id, (c) => {
      c.enabled = cfg.enabled
      c.policy = cfg.policy
      // 微信凭据由扫码写入，界面不覆盖
      c.creds = id === 'weixin' ? c.creds : { ...cfg.creds }
    })
    await this.restart(id)
  }

  // ───────────────────────── 收到消息 ─────────────────────────
  private async inbound(id: ChannelId, m: Inbound): Promise<void> {
    const key = `${id}:${m.msgId}`
    const now = Date.now()
    if (this.seen.has(key)) return
    this.seen.set(key, now)
    if (this.seen.size > 2000) for (const [k, t] of this.seen) if (now - t > 3600_000) this.seen.delete(k)

    const adapter = this.adapters.get(id)
    if (!adapter) return
    const c = this.cfg(id)
    const allowed = c.policy === 'open' || c.allow.some((x) => x.id === m.senderId)
    if (!allowed) {
      let p = this.pending.find((x) => x.channel === id && x.senderId === m.senderId)
      if (!p) {
        const label = m.media?.map((x) => ({ image: '[图片]', voice: '[语音]', file: `[文件 ${x.name ?? ''}]`, video: '[视频]' })[x.kind]).join(' ') ?? ''
        p = { channel: id, senderId: m.senderId, chatId: m.chatId, name: m.senderName, code: code(), text: (m.text || label).slice(0, 120), at: now }
        this.pending.push(p)
        this.broadcast()
      }
      await adapter
        .reply(m, `你好，我是玄枢。首次对话需要主人批准，配对码：${p.code}（1 小时内有效）。\n主人在玄枢「设置 › 消息渠道」里点「批准」后即可开始对话。`)
        .catch(() => undefined)
      return
    }

    const via: ChatVia = { channel: id, chat: m.chatId, name: m.senderName }
    let stopTyping: () => void = () => undefined
    try {
      stopTyping = (await adapter.typing?.(m)) ?? stopTyping
    } catch {
      /* 忽略 */
    }
    let reply: string
    let voice = false
    try {
      let text = m.text
      if (m.media?.length) {
        // 图片看图、语音转文字、文件抽取文字，都存进收件箱
        const prep = await this.media.prepare(m)
        text = prep.text
        voice = prep.voice && !m.text.trim()
      }
      reply = text ? await this.orch.handleExternal(text, via) : '收到了，但没能读到内容，可以再发一次吗？'
    } catch (e: any) {
      reply = `抱歉，处理时出错了：${e?.message ?? e}`
    } finally {
      stopTyping()
    }
    try {
      await adapter.reply(m, reply || '好的。')
    } catch (e: any) {
      console.warn(`[gateway:${id}] 回复失败`, e?.message ?? e)
      this.setStatus(id, { state: 'error', detail: `回复失败：${e?.message ?? e}` })
    }
    // 对方发语音，就再附一条语音回复（目前飞书支持）
    if (voice && reply && adapter.voiceReply && adapter.sendFile && this.store.data.settings.channelVoiceReply !== false) await this.voiceReply(adapter, m, reply)
  }

  private async voiceReply(adapter: Adapter, m: Inbound, reply: string): Promise<void> {
    const text = plainSpeech(reply)
    if (!text || text.length > 600) return
    const path = join(tmpdir(), `xs-reply-${Date.now()}.opus`)
    try {
      const { audio, durationMs } = await ttsOpus(this.store.data.settings, text)
      writeFileSync(path, audio)
      await adapter.sendFile!(m.chatId, { path, kind: 'voice', name: '语音回复.opus', size: audio.length, durationMs }, m)
    } catch (e: any) {
      console.warn(`[gateway:${adapter.id}] 语音回复失败`, e?.message ?? e)
    } finally {
      try {
        unlinkSync(path)
      } catch {
        /* 忽略 */
      }
    }
  }

  /** 把本机文件发到某个聊天（主对话的 send_file、子智能体的交付物） */
  async sendFile(via: ChatVia, path: string): Promise<void> {
    const a = this.adapters.get(via.channel)
    if (!a) throw new Error('该渠道当前未连接')
    if (!a.sendFile) throw new Error('该渠道暂不支持发送文件')
    await a.sendFile(via.chat, outFile(path))
  }

  /** 子智能体完成后，回报给发起它的聊天 */
  private async notify(via: ChatVia, text: string, files: string[] = []): Promise<void> {
    const a = this.adapters.get(via.channel)
    if (!a) return
    try {
      await a.send(via.chat, text)
    } catch (e: any) {
      console.warn(`[gateway:${via.channel}] 回报失败`, e?.message ?? e)
      return
    }
    const failed: string[] = []
    for (const f of files) {
      try {
        await this.sendFile(via, f)
      } catch (e: any) {
        failed.push(`《${f.split('/').pop()}》：${e?.message ?? e}`)
      }
    }
    if (failed.length) await a.send(via.chat, `有文件没能发过来，可以在电脑上查看：\n${failed.join('\n')}`).catch(() => undefined)
  }

  // ───────────────────────── 联系人 ─────────────────────────
  async approve(id: ChannelId, senderId: string, ok: boolean): Promise<void> {
    const p = this.pending.find((x) => x.channel === id && x.senderId === senderId)
    this.pending = this.pending.filter((x) => x !== p)
    if (p && ok) {
      this.patchCfg(id, (c) => {
        if (!c.allow.some((x) => x.id === senderId)) c.allow.push({ id: senderId, name: p.name, addedAt: Date.now() })
      })
    }
    this.broadcast()
    const a = this.adapters.get(id)
    if (p && a && ok) {
      await a.send(p.chatId, '主人已批准，现在可以直接和我对话了。').catch(() => undefined)
    }
  }

  removeContact(id: ChannelId, senderId: string): void {
    this.patchCfg(id, (c) => (c.allow = c.allow.filter((x) => x.id !== senderId)))
    this.broadcast()
  }

  // ───────────────────────── 微信扫码 ─────────────────────────
  async weixinLogin(): Promise<void> {
    this.loginAbort?.abort()
    const ac = new AbortController()
    this.loginAbort = ac
    this.login = { stage: 'qr', detail: '正在获取二维码…' }
    this.broadcast()
    try {
      const creds = await weixinLogin(
        {
          onQr: async (content) => {
            const qr = await QRCode.toDataURL(content, { margin: 1, width: 240, color: { dark: '#000000', light: '#ffffff' } })
            if (ac.signal.aborted) return
            this.login = { qr, stage: 'qr', detail: '请用手机微信扫码' }
            this.broadcast()
          },
          onStage: (stage, detail) => {
            this.login = { ...(this.login ?? {}), stage, detail }
            this.broadcast()
          },
          askPin: () => new Promise((r) => (this.pinWaiter = r))
        },
        ac.signal
      )
      this.patchCfg('weixin', (c) => {
        c.enabled = true
        c.creds = { token: creds.token, baseUrl: creds.baseUrl, botId: creds.botId, userId: creds.userId, cursor: '' }
        // 扫码的人就是主人
        if (creds.userId && !c.allow.some((x) => x.id === creds.userId)) c.allow.push({ id: creds.userId, name: '我（微信）', addedAt: Date.now() })
      })
      this.login = { stage: 'done', detail: '绑定成功' }
      this.broadcast()
      await this.restart('weixin')
    } catch (e: any) {
      if (ac.signal.aborted) return
      this.login = { stage: 'error', detail: e?.message ?? String(e) }
      this.broadcast()
    }
  }

  weixinPin(v: string): void {
    this.pinWaiter?.(v)
    this.pinWaiter = null
  }

  async weixinLogout(): Promise<void> {
    this.loginAbort?.abort()
    this.login = undefined
    this.patchCfg('weixin', (c) => {
      c.enabled = false
      c.creds = {}
    })
    await this.restart('weixin')
  }
}

/** 语音播报用：去掉 Markdown 记号与链接 */
function plainSpeech(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*(#+|[-*+]|\d+\.|>)\s*/gm, '')
    .replace(/[*_`|~]/g, '')
    .replace(/\n{2,}/g, '\n')
    .trim()
}
