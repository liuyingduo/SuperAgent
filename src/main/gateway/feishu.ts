/**
 * 飞书：企业自建应用机器人，长连接接收事件（无需公网地址）。
 * 需要：App ID、App Secret；事件 im.message.receive_v1；权限 im:message.p2p_msg:readonly、
 * im:message.group_at_msg:readonly、im:message:send_as_bot。
 */
import * as lark from '@larksuiteoapi/node-sdk'
import type { Adapter, AdapterHooks, Inbound } from './types'
import { chunks, plainText } from './types'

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
          if (m.message_type === 'text') {
            try {
              text = JSON.parse(m.content ?? '{}').text ?? ''
            } catch {
              text = ''
            }
          } else if (m.message_type === 'post') {
            text = postText(m.content)
          } else {
            text = `[${m.message_type} 消息，暂只支持文字]`
          }
          const isGroup = m.chat_type !== 'p2p'
          if (isGroup && !(m.mentions?.length > 0)) return
          text = text.replace(/@_user_\d+\s*/g, '').trim()
          if (!text) return
          const sender = data.sender?.sender_id?.open_id ?? 'unknown'
          hooks.onMessage({
            msgId: m.message_id,
            chatId: m.chat_id,
            senderId: sender,
            senderName: isGroup ? `群聊成员 ${sender.slice(-6)}` : `用户 ${sender.slice(-6)}`,
            isGroup,
            text,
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

  async reply(m: Inbound, text: string): Promise<void> {
    const id = (m.ctx as { messageId?: string })?.messageId
    if (!this.client) throw new Error('飞书未连接')
    for (const part of chunks(plainText(text), 3500)) {
      const content = JSON.stringify({ text: part })
      if (id) await this.client.im.v1.message.reply({ path: { message_id: id }, data: { msg_type: 'text', content } })
      else await this.send(m.chatId, part)
    }
  }

  async send(chatId: string, text: string): Promise<void> {
    if (!this.client) throw new Error('飞书未连接')
    for (const part of chunks(plainText(text), 3500)) {
      await this.client.im.v1.message.create({
        params: { receive_id_type: 'chat_id' },
        data: { receive_id: chatId, msg_type: 'text', content: JSON.stringify({ text: part }) }
      })
    }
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
