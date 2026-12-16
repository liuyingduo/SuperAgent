/**
 * 飞书：企业自建应用机器人，长连接接收事件（无需公网地址）。
 * 需要：App ID、App Secret；事件 im.message.receive_v1；权限 im:message.p2p_msg:readonly、
 * im:message.group_at_msg:readonly、im:message:send_as_bot；收发图片文件还需 im:resource。
 */
import * as lark from '@larksuiteoapi/node-sdk'
import { readFileSync } from 'fs'
import { extname } from 'path'
import type { Readable } from 'stream'
import type { Adapter, AdapterHooks, Inbound, InboundMedia, OutFile } from './types'
import { chunks, plainText, tablesToLists } from './types'

async function readAll(r: Readable): Promise<Buffer> {
  const parts: Buffer[] = []
  for await (const c of r) parts.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
  return Buffer.concat(parts)
}

/** 飞书消息卡片（JSON 2.0），正文用 Markdown 渲染 */
function card(md: string): string {
  return JSON.stringify({ schema: '2.0', config: { width_mode: 'fill' }, body: { elements: [{ tag: 'markdown', content: md }] } })
}

export class FeishuAdapter implements Adapter {
  readonly id = 'feishu' as const
  private ws: lark.WSClient | null = null
  private client: lark.Client | null = null

  async start(creds: Record<string, string>, hooks: AdapterHooks): Promise<void> {
    const appId = creds.appId?.trim()
    const appSecret = creds.appSecret?.trim()
    if (!appId || !appSecret) throw new Error('请填写 App ID 与 App Secret')
    const domain = creds.domain === 'lark' ? lark.Domain.Lark : lark.Domain.Feishu
    this.client = new lark.Client({ appId, appSecret, domain, loggerLevel: lark.LoggerLevel.error })
    // 先验证凭据，避免长连接静默重试
    let tok: any
    try {
      tok = await this.client.auth.v3.tenantAccessToken.internal({ data: { app_id: appId, app_secret: appSecret } })
    } catch (e: any) {
      throw new Error(`App ID 或 App Secret 无效（飞书返回：${String(e?.message ?? e).replace(/^failed to get tenant_access_token,?\s*/i, '')}）`)
    }
    if (tok?.code) throw new Error(`App ID 或 App Secret 无效（飞书返回：${tok.msg ?? tok.code}）`)

    const dispatcher = new lark.EventDispatcher({}).register({
      'im.message.receive_v1': async (data: any) => {
        try {
          const m = data?.message
          if (!m || data?.sender?.sender_type === 'app') return
          let text = ''
          const media: InboundMedia[] = []
          let c: any = {}
          try {
            c = JSON.parse(m.content ?? '{}')
          } catch {
            c = {}
          }
          const res = (key: string, type: 'image' | 'file') => async (): Promise<Buffer> => {
            const r = await this.client!.im.v1.messageResource.get({ path: { message_id: m.message_id, file_key: key }, params: { type } })
            return readAll(r.getReadableStream())
          }
          switch (m.message_type) {
            case 'text':
              text = c.text ?? ''
              break
            case 'post':
              text = postText(m.content)
              for (const key of postImages(m.content)) media.push({ kind: 'image', fetch: res(key, 'image') })
              break
            case 'image':
              media.push({ kind: 'image', fetch: res(c.image_key, 'image') })
              break
            case 'audio':
              media.push({ kind: 'voice', name: '语音.ogg', fetch: res(c.file_key, 'file') })
              break
            case 'file':
              media.push({ kind: 'file', name: c.file_name, fetch: res(c.file_key, 'file') })
              break
            case 'media':
              media.push({ kind: 'video', name: c.file_name, fetch: res(c.file_key, 'file') })
              break
            default:
              text = `[${m.message_type} 类型的消息，暂不支持]`
          }
          const isGroup = m.chat_type !== 'p2p'
          if (isGroup && !(m.mentions?.length > 0) && !media.length) return
          text = text.replace(/@_user_\d+\s*/g, '').trim()
          if (!text && !media.length) return
          const sender = data.sender?.sender_id?.open_id ?? 'unknown'
          hooks.onMessage({
            msgId: m.message_id,
            chatId: m.chat_id,
            senderId: sender,
            senderName: isGroup ? `群聊成员 ${sender.slice(-6)}` : `用户 ${sender.slice(-6)}`,
            isGroup,
            text,
            media,
            ctx: { messageId: m.message_id }
          })
        } catch (e: any) {
          hooks.log(`飞书消息处理失败：${e?.message ?? e}`)
        }
      }
    })

    hooks.onStatus({ state: 'connecting', detail: '正在建立长连接…' })
    this.ws = new lark.WSClient({
      appId,
      appSecret,
      domain,
      loggerLevel: lark.LoggerLevel.error,
      autoReconnect: true,
      source: 'xuanshu',
      onReady: () => hooks.onStatus({ state: 'online', detail: '已连接（长连接）' }),
      onError: (err: Error) => hooks.onStatus({ state: 'error', detail: err.message }),
      onReconnecting: () => hooks.onStatus({ state: 'connecting', detail: '连接断开，正在重连…' }),
      onReconnected: () => hooks.onStatus({ state: 'online', detail: '已重新连接' })
    } as any)
    await this.ws.start({ eventDispatcher: dispatcher })
  }

  async stop(): Promise<void> {
    try {
      ;(this.ws as any)?.close?.({ force: true })
    } catch {
      /* 忽略 */
    }
    this.ws = null
    this.client = null
  }

  readonly voiceReply = true

  /** 优先发消息卡片（Markdown 渲染），卡片被拒时退回纯文字 */
  private async post(chatId: string, replyTo: string | undefined, msg_type: string, content: string): Promise<void> {
    if (!this.client) throw new Error('飞书未连接')
    const r: any = replyTo
      ? await this.client.im.v1.message.reply({ path: { message_id: replyTo }, data: { msg_type, content } })
      : await this.client.im.v1.message.create({ params: { receive_id_type: 'chat_id' }, data: { receive_id: chatId, msg_type, content } })
    if (r?.code) throw new Error(`飞书发送失败：${r.msg ?? r.code}`)
  }

  private async deliver(chatId: string, replyTo: string | undefined, text: string): Promise<void> {
    for (const part of chunks(tablesToLists(text), 8000)) {
      try {
        await this.post(chatId, replyTo, 'interactive', card(part))
      } catch {
        for (const p of chunks(plainText(part), 3500)) await this.post(chatId, replyTo, 'text', JSON.stringify({ text: p }))
      }
      replyTo = undefined
    }
  }

  async reply(m: Inbound, text: string): Promise<void> {
    await this.deliver(m.chatId, (m.ctx as { messageId?: string })?.messageId, text)
  }

  async send(chatId: string, text: string): Promise<void> {
    await this.deliver(chatId, undefined, text)
  }

  async sendFile(chatId: string, f: OutFile, m?: Inbound): Promise<void> {
    if (!this.client) throw new Error('飞书未连接')
    const replyTo = (m?.ctx as { messageId?: string })?.messageId
    const buf = readFileSync(f.path)
    if (f.kind === 'image' && buf.length <= 10 * 1024 * 1024) {
      const r: any = await this.client.im.v1.image.create({ data: { image_type: 'message', image: buf } })
      const key = r?.image_key ?? r?.data?.image_key
      if (!key) throw new Error('飞书图片上传失败')
      return this.post(chatId, replyTo, 'image', JSON.stringify({ image_key: key }))
    }
    const ext = extname(f.name).toLowerCase()
    const file_type =
      f.kind === 'voice' ? 'opus' : ext === '.pdf' ? 'pdf' : /^\.docx?$/.test(ext) ? 'doc' : /^\.xlsx?$/.test(ext) ? 'xls' : /^\.pptx?$/.test(ext) ? 'ppt' : 'stream'
    const r: any = await this.client.im.v1.file.create({
      data: { file_type, file_name: f.name, file: buf, ...(f.kind === 'voice' && f.durationMs ? { duration: f.durationMs } : {}) }
    })
    const key = r?.file_key ?? r?.data?.file_key
    if (!key) throw new Error('飞书文件上传失败')
    await this.post(chatId, replyTo, f.kind === 'voice' ? 'audio' : 'file', JSON.stringify({ file_key: key }))
  }
}

/** 富文本消息提取纯文字 */
function postText(content: string): string {
  try {
    const j = JSON.parse(content ?? '{}')
    const body = j.content ? j : (Object.values(j)[0] as any)
    const lines: string[] = []
    if (body?.title) lines.push(body.title)
    for (const row of body?.content ?? []) lines.push(row.map((n: any) => n.text ?? '').join(''))
    return lines.join('\n')
  } catch {
    return ''
  }
}

/** 富文本消息里的图片 */
function postImages(content: string): string[] {
  try {
    const j = JSON.parse(content ?? '{}')
    const body = j.content ? j : (Object.values(j)[0] as any)
    const keys: string[] = []
    for (const row of body?.content ?? []) for (const n of row) if (n.tag === 'img' && n.image_key) keys.push(n.image_key)
    return keys
  } catch {
    return []
  }
}
