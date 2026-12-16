/**
 * 企业微信：智能机器人 API 模式 · 长连接（无需公网地址）。
 * 需要：Bot ID、长连接 Secret。同一机器人同一时间只能有一个连接。
 */
import { WSClient, generateReqId } from '@wecom/aibot-node-sdk'
import { readFileSync } from 'fs'
import type { Adapter, AdapterHooks, Inbound, InboundMedia, OutFile } from './types'
import { chunks } from './types'

interface Ctx {
  frame: any
  streamId: string
}

const quiet = { debug() {}, info() {}, warn() {}, error() {} }

export class WecomAdapter implements Adapter {
  readonly id = 'wecom' as const
  private ws: WSClient | null = null

  async start(creds: Record<string, string>, hooks: AdapterHooks): Promise<void> {
    const botId = creds.botId?.trim()
    const secret = creds.secret?.trim()
    if (!botId || !secret) throw new Error('请填写 Bot ID 与 Secret')
    const ws = new WSClient({ botId, secret, maxReconnectAttempts: -1, maxAuthFailureAttempts: 3, logger: quiet as any })
    this.ws = ws
    const onMsg = (frame: any, text: string, media: InboundMedia[] = []): void => {
      const b = frame.body ?? {}
      const isGroup = b.chattype === 'group'
      const clean = text.replace(/^@\S+\s*/, '').trim()
      if (!clean && !media.length) return
      const sender = b.from?.userid ?? 'unknown'
      hooks.onMessage({
        msgId: b.msgid,
        chatId: isGroup ? b.chatid : sender,
        senderId: sender,
        senderName: sender.length > 24 ? `成员 ${sender.slice(-6)}` : sender,
        isGroup,
        text: clean,
        media,
        ctx: { frame, streamId: generateReqId('stream') } satisfies Ctx
      })
    }
    /** 下载链接五分钟内有效，所以收到就由媒体管线立即拉取 */
    const dl =
      (c: { url?: string; aeskey?: string } | undefined) =>
      async (): Promise<Buffer> => {
        if (!c?.url || !this.ws) throw new Error('企业微信下载地址缺失')
        return (await this.ws.downloadFile(c.url, c.aeskey)).buffer
      }
    ws.on('message.text', (f: any) => onMsg(f, String(f.body?.text?.content ?? '')))
    ws.on('message.voice', (f: any) => onMsg(f, '', [{ kind: 'voice', transcript: String(f.body?.voice?.content ?? '') }]))
    ws.on('message.image', (f: any) => onMsg(f, '', [{ kind: 'image', fetch: dl(f.body?.image) }]))
    ws.on('message.file', (f: any) => onMsg(f, '', [{ kind: 'file', fetch: dl(f.body?.file) }]))
    ws.on('message.video', (f: any) => onMsg(f, '', [{ kind: 'video', name: '视频.mp4', fetch: dl(f.body?.video) }]))
    ws.on('message.mixed', (f: any) => {
      let text = ''
      const media: InboundMedia[] = []
      for (const it of f.body?.mixed?.msg_item ?? []) {
        if (it.msgtype === 'text') text += String(it.text?.content ?? '')
        else if (it.msgtype === 'image') media.push({ kind: 'image', fetch: dl(it.image) })
      }
      onMsg(f, text, media)
    })
    ws.on('authenticated', () => hooks.onStatus({ state: 'online', detail: '已连接（长连接）' }))
    ws.on('reconnecting', () => hooks.onStatus({ state: 'connecting', detail: '连接断开，正在重连…' }))
    ws.on('error', (e: Error) =>
      hooks.onStatus({
        state: 'error',
        detail: /auth failure/i.test(e.message) ? 'Bot ID 或 Secret 无效，认证失败（也请确认连接方式选的是「使用长连接」）' : /reconnect/i.test(e.message) ? '多次重连失败，请检查网络' : e.message
      })
    )
    ws.on('event.disconnected_event', () => hooks.onStatus({ state: 'error', detail: '同一机器人在别处建立了新连接，本机已被断开' }))
    hooks.onStatus({ state: 'connecting', detail: '正在建立长连接…' })
    ws.connect()
  }

  async stop(): Promise<void> {
    try {
      this.ws?.disconnect()
    } catch {
      /* 忽略 */
    }
    this.ws = null
  }

  /** 先回一条「思考中」的流式消息，完成后在同一条消息里更新为最终回复 */
  async typing(m: Inbound): Promise<() => void> {
    const ctx = m.ctx as Ctx
    try {
      await this.ws?.replyStream(ctx.frame, ctx.streamId, '玄枢思考中…', false)
    } catch {
      /* 忽略 */
    }
    return () => undefined
  }

  async reply(m: Inbound, text: string): Promise<void> {
    if (!this.ws) throw new Error('企业微信未连接')
    const ctx = m.ctx as Ctx
    const parts = chunks(text, 6000)
    await this.ws.replyStream(ctx.frame, ctx.streamId, parts[0] ?? '', true)
    for (const p of parts.slice(1)) await this.send(m.chatId, p)
  }

  async send(chatId: string, text: string): Promise<void> {
    if (!this.ws) throw new Error('企业微信未连接')
    for (const part of chunks(text, 6000)) await this.ws.sendMessage(chatId, { msgtype: 'markdown', markdown: { content: part } })
  }

  async sendFile(chatId: string, f: OutFile, m?: Inbound): Promise<void> {
    if (!this.ws) throw new Error('企业微信未连接')
    // 语音需 AMR，文件管线产出的是 Opus/MP3，所以统一按文件发
    const type = f.kind === 'image' || f.kind === 'video' ? f.kind : 'file'
    const { media_id } = await this.ws.uploadMedia(readFileSync(f.path), { type, filename: f.name })
    if (m) await this.ws.replyMedia((m.ctx as Ctx).frame, type, media_id)
    else await this.ws.sendMediaMessage(chatId, type, media_id)
  }
}
