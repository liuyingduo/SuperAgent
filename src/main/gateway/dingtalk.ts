/**
 * 钉钉：企业内部应用机器人，Stream 模式（无需公网地址）。
 * 需要：Client ID（AppKey）、Client Secret（AppSecret）；机器人消息接收模式选「Stream 模式」。
 */
import { DWClient, TOPIC_ROBOT } from 'dingtalk-stream'
import type { Adapter, AdapterHooks, Inbound } from './types'
import { chunks } from './types'

interface Ctx {
  webhook: string
  expires: number
  robotCode: string
  staffId: string
  conversationId: string
  isGroup: boolean
}

export class DingtalkAdapter implements Adapter {
  readonly id = 'dingtalk' as const
  private client: DWClient | null = null
  private timer: NodeJS.Timeout | null = null
  /** 每个聊天最近一次的回复上下文，用于之后主动回报 */
  private chats = new Map<string, Ctx>()

  async start(creds: Record<string, string>, hooks: AdapterHooks): Promise<void> {
    const clientId = creds.clientId?.trim()
    const clientSecret = creds.clientSecret?.trim()
    if (!clientId || !clientSecret) throw new Error('请填写 Client ID 与 Client Secret')
    // 先校验凭据：SDK 在凭据错误时只会静默重连
    const r = await fetch(`https://oapi.dingtalk.com/gettoken?appkey=${encodeURIComponent(clientId)}&appsecret=${encodeURIComponent(clientSecret)}`)
    const j: any = await r.json().catch(() => ({}))
    if (j.errcode) throw new Error(`Client ID 或 Client Secret 无效（钉钉返回：${j.errmsg ?? j.errcode}）`)
    const client = new DWClient({ clientId, clientSecret, keepAlive: true })
    this.client = client
    client.registerCallbackListener(TOPIC_ROBOT, (res) => {
      // 立即确认，避免 60 秒后重推
      try {
        client.socketCallBackResponse(res.headers.messageId, { status: 'SUCCESS' })
      } catch {
        /* 忽略 */
      }
      try {
        const m = JSON.parse(res.data)
        const isGroup = String(m.conversationType) === '2'
        let text = m.msgtype === 'text' ? String(m.text?.content ?? '') : m.content?.recognition ? String(m.content.recognition) : ''
        text = text.trim()
        if (!text) text = `[${m.msgtype} 消息，暂只支持文字]`
        const ctx: Ctx = {
          webhook: m.sessionWebhook,
          expires: Number(m.sessionWebhookExpiredTime) || 0,
          robotCode: m.robotCode || clientId,
          staffId: m.senderStaffId,
          conversationId: m.conversationId,
          isGroup
        }
        this.chats.set(m.conversationId, ctx)
        hooks.onMessage({
          msgId: m.msgId,
          chatId: m.conversationId,
          senderId: m.senderStaffId || m.senderId,
          senderName: m.senderNick || '钉钉用户',
          isGroup,
          text,
          ctx
        })
      } catch (e: any) {
        hooks.log(`钉钉消息处理失败：${e?.message ?? e}`)
      }
    })
    hooks.onStatus({ state: 'connecting', detail: '正在建立 Stream 连接…' })
    await client.connect()
    let last = ''
    this.timer = setInterval(() => {
      const now = client.connected ? 'online' : 'connecting'
      if (now !== last) {
        last = now
        hooks.onStatus(client.connected ? { state: 'online', detail: '已连接（Stream 模式）' } : { state: 'connecting', detail: '连接断开，正在重连…' })
      }
    }, 2000)
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    try {
      this.client?.disconnect()
    } catch {
      /* 忽略 */
    }
    this.client = null
  }

  private async token(): Promise<string> {
    if (!this.client) throw new Error('钉钉未连接')
    return String(await this.client.getAccessToken())
  }

  async reply(m: Inbound, text: string): Promise<void> {
    await this.deliver(m.ctx as Ctx, text)
  }

  async send(chatId: string, text: string): Promise<void> {
    const ctx = this.chats.get(chatId)
    if (!ctx) throw new Error('找不到这个钉钉会话（应用重启后需对方先发一条消息）')
    await this.deliver(ctx, text)
  }

  private async deliver(ctx: Ctx, text: string): Promise<void> {
    const token = await this.token()
    for (const part of chunks(text, 4000)) {
      const md = { title: '玄枢', text: part }
      if (ctx.webhook && ctx.expires > Date.now() + 5000) {
        await post(ctx.webhook, token, { msgtype: 'markdown', markdown: md })
      } else if (ctx.isGroup) {
        await post('https://api.dingtalk.com/v1.0/robot/groupMessages/send', token, {
          robotCode: ctx.robotCode,
          openConversationId: ctx.conversationId,
          msgKey: 'sampleMarkdown',
          msgParam: JSON.stringify(md)
        })
      } else {
        await post('https://api.dingtalk.com/v1.0/robot/oToMessages/batchSend', token, {
          robotCode: ctx.robotCode,
          userIds: [ctx.staffId],
          msgKey: 'sampleMarkdown',
          msgParam: JSON.stringify(md)
        })
      }
    }
  }
}

async function post(url: string, token: string, body: unknown): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-acs-dingtalk-access-token': token },
    body: JSON.stringify(body)
  })
  const t = await res.text()
  if (!res.ok) throw new Error(`钉钉发送失败（${res.status}）：${t.slice(0, 200)}`)
  try {
    const j = JSON.parse(t)
    if (j.errcode && j.errcode !== 0) throw new Error(`钉钉发送失败：${j.errmsg ?? j.errcode}`)
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('钉钉')) throw e
  }
}
