/**
 * 微信：腾讯官方 iLink 机器人协议（openclaw-weixin 同款）。
 * 扫码绑定后，用户在微信里与「机器人」单聊；长轮询收消息，无需公网地址。
 * 协议文档：https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol.md
 */
import { randomBytes, randomUUID } from 'crypto'
import type { Adapter, AdapterHooks, Inbound } from './types'
import { chunks, plainText } from './types'

const API = 'https://ilinkai.weixin.qq.com'
/** 协议要求前三位是 openclaw-weixin 插件版本，自身版本放在后缀 */
const PLUGIN_VERSION = '3.0.1'
const CHANNEL_VERSION = `${PLUGIN_VERSION}/xuanshu-0.1.0`
const CLIENT_VERSION = String((3 << 16) | (0 << 8) | 1)
const baseInfo = (): Record<string, string> => ({ channel_version: CHANNEL_VERSION, bot_agent: 'Xuanshu/0.1.0' })

function uin(): string {
  return Buffer.from(String(randomBytes(4).readUInt32BE(0))).toString('base64')
}

function headers(token?: string): Record<string, string> {
  const h: Record<string, string> = {
    'Content-Type': 'application/json',
    AuthorizationType: 'ilink_bot_token',
    'X-WECHAT-UIN': uin(),
    'iLink-App-Id': 'bot',
    'iLink-App-ClientVersion': CLIENT_VERSION
  }
  if (token) h.Authorization = `Bearer ${token}`
  return h
}

async function postJson(base: string, path: string, body: Record<string, unknown>, token?: string, timeoutMs = 15000, signal?: AbortSignal): Promise<any> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  const onAbort = (): void => ac.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const res = await fetch(`${base.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify(token ? { ...body, base_info: baseInfo() } : body),
      signal: ac.signal
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`微信接口 ${path} 失败（${res.status}）：${text.slice(0, 160)}`)
    return text ? JSON.parse(text) : {}
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

// ───────────────────────── 扫码绑定 ─────────────────────────
export interface LoginCallbacks {
  onQr(content: string): void
  onStage(stage: 'scanned' | 'pin' | 'error', detail: string): void
  /** 需要手机上显示的数字时调用，返回用户输入 */
  askPin(): Promise<string>
}

export interface WeixinCreds {
  token: string
  baseUrl: string
  botId: string
  userId: string
}

export async function weixinLogin(cb: LoginCallbacks, signal: AbortSignal): Promise<WeixinCreds> {
  const fetchQr = async (): Promise<string> => {
    const j = await postJson(API, '/ilink/bot/get_bot_qrcode?bot_type=3', { local_token_list: [] })
    if (!j.qrcode || !j.qrcode_img_content) throw new Error('获取二维码失败：' + JSON.stringify(j).slice(0, 160))
    cb.onQr(String(j.qrcode_img_content))
    return String(j.qrcode)
  }
  let qrcode = await fetchQr()
  let host = API
  let pin = ''
  let refresh = 1
  while (!signal.aborted) {
    const q = new URLSearchParams({ qrcode })
    if (pin) q.set('verify_code', pin)
    let j: any = { status: 'wait' }
    try {
      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), 36000)
      signal.addEventListener('abort', () => ac.abort(), { once: true })
      const res = await fetch(`${host}/ilink/bot/get_qrcode_status?${q}`, {
        headers: { 'iLink-App-Id': 'bot', 'iLink-App-ClientVersion': CLIENT_VERSION },
        signal: ac.signal
      })
      clearTimeout(timer)
      if (res.ok) j = await res.json()
    } catch {
      j = { status: 'wait' }
    }
    if (signal.aborted) break
    const st = String(j.status ?? 'wait')
    if (st === 'confirmed') {
      if (!j.bot_token) throw new Error('绑定成功但未返回凭据')
      return { token: j.bot_token, baseUrl: j.baseurl || API, botId: j.ilink_bot_id ?? '', userId: j.ilink_user_id ?? '' }
    }
    if (st.includes('need_verifycode')) {
      cb.onStage('pin', '请输入手机微信上显示的数字')
      pin = (await cb.askPin()).trim()
      continue
    }
    if (st === 'scaned') {
      pin = ''
      cb.onStage('scanned', '已扫码，请在手机上确认')
      continue
    }
    if (st === 'scaned_but_redirect' && j.redirect_host) {
      host = `https://${j.redirect_host}`
      continue
    }
    if (st === 'binded_redirect') throw new Error('这个微信已经绑定过了；如需重新绑定，请先在微信里解除后重试')
    if (st === 'expired' || st === 'verify_code_blocked') {
      if (++refresh > 3) throw new Error('二维码多次过期，请稍后重试')
      pin = ''
      host = API
      qrcode = await fetchQr()
    }
  }
  throw new Error('已取消')
}

// ───────────────────────── 收发消息 ─────────────────────────
export class WeixinAdapter implements Adapter {
  readonly id = 'weixin' as const
  private creds: WeixinCreds | null = null
  private abort: AbortController | null = null
  /** 回复必须带回对方最近一条消息的 context_token */
  private ctxTokens = new Map<string, string>()
  private typingTicket = ''
  onCursor?: (cursor: string) => void

  async start(c: Record<string, string>, hooks: AdapterHooks): Promise<void> {
    if (!c.token) throw new Error('尚未扫码绑定')
    this.creds = { token: c.token, baseUrl: c.baseUrl || API, botId: c.botId ?? '', userId: c.userId ?? '' }
    this.abort = new AbortController()
    const signal = this.abort.signal
    await postJson(this.creds.baseUrl, '/ilink/bot/msg/notifystart', {}, this.creds.token).catch(() => undefined)
    hooks.onStatus({ state: 'online', detail: '已绑定，正在接收消息' })
    void this.poll(c.cursor ?? '', hooks, signal)
  }

  private async poll(cursor: string, hooks: AdapterHooks, signal: AbortSignal): Promise<void> {
    let buf = cursor
    let fails = 0
    while (!signal.aborted && this.creds) {
      try {
        const j = await postJson(this.creds.baseUrl, '/ilink/bot/getupdates', { get_updates_buf: buf }, this.creds.token, 40000, signal)
        const code = j.ret || j.errcode
        if (code === -14) {
          hooks.onStatus({ state: 'error', detail: '微信登录已过期，请重新扫码绑定' })
          return
        }
        if (code) throw new Error(`getupdates 返回 ${code} ${j.errmsg ?? ''}`)
        if (fails) hooks.onStatus({ state: 'online', detail: '已绑定，正在接收消息' })
        fails = 0
        if (j.get_updates_buf) {
          buf = j.get_updates_buf
          this.onCursor?.(buf)
        }
        for (const m of j.msgs ?? []) this.handle(m, hooks)
      } catch (e: any) {
        if (signal.aborted) return
        // 长轮询超时属正常
        if (e?.name === 'AbortError') continue
        fails++
        hooks.onStatus({ state: 'connecting', detail: `接收消息出错，正在重试：${String(e?.message ?? e).slice(0, 80)}` })
        await new Promise((r) => setTimeout(r, Math.min(30000, 2000 * fails)))
      }
    }
  }

  private handle(m: any, hooks: AdapterHooks): void {
    if (m.message_type !== 1) return
    const from = String(m.from_user_id ?? '')
    if (!from) return
    if (m.context_token) this.ctxTokens.set(from, m.context_token)
    const parts: string[] = []
    for (const it of m.item_list ?? []) {
      if (it.type === 1 && it.text_item?.text) parts.push(it.text_item.text)
      else if (it.type === 3 && it.voice_item?.text) parts.push(it.voice_item.text)
      else if (it.type === 2) parts.push('[图片]')
      else if (it.type === 4) parts.push(`[文件 ${it.file_item?.file_name ?? ''}]`)
      else if (it.type === 5) parts.push('[视频]')
    }
    const text = parts.join('\n').trim()
    if (!text) return
    hooks.onMessage({
      msgId: `${from}:${m.message_id ?? m.seq ?? Date.now()}`,
      chatId: from,
      senderId: from,
      senderName: from === this.creds?.userId ? '我（微信）' : `微信用户 ${from.slice(-6)}`,
      isGroup: false,
      text
    })
  }

  async stop(): Promise<void> {
    this.abort?.abort()
    this.abort = null
    if (this.creds) await postJson(this.creds.baseUrl, '/ilink/bot/msg/notifystop', {}, this.creds.token, 5000).catch(() => undefined)
    this.creds = null
  }

  async typing(m: Inbound): Promise<() => void> {
    const c = this.creds
    if (!c) return () => undefined
    try {
      if (!this.typingTicket) {
        const j = await postJson(c.baseUrl, '/ilink/bot/getconfig', { ilink_user_id: m.chatId, context_token: this.ctxTokens.get(m.chatId) }, c.token)
        if (j.ret === 0 && j.typing_ticket) this.typingTicket = j.typing_ticket
      }
      if (!this.typingTicket) return () => undefined
      const set = (status: 1 | 2): Promise<unknown> =>
        postJson(c.baseUrl, '/ilink/bot/sendtyping', { ilink_user_id: m.chatId, typing_ticket: this.typingTicket, status }, c.token).catch(() => undefined)
      await set(1)
      const keep = setInterval(() => void set(1), 8000)
      return () => {
        clearInterval(keep)
        void set(2)
      }
    } catch {
      return () => undefined
    }
  }

  async reply(m: Inbound, text: string): Promise<void> {
    await this.send(m.chatId, text)
  }

  async send(chatId: string, text: string): Promise<void> {
    const c = this.creds
    if (!c) throw new Error('微信未连接')
    for (const part of chunks(plainText(text), 1800)) {
      const j = await postJson(
        c.baseUrl,
        '/ilink/bot/sendmessage',
        {
          msg: {
            from_user_id: '',
            to_user_id: chatId,
            client_id: randomUUID(),
            message_type: 2,
            message_state: 2,
            context_token: this.ctxTokens.get(chatId),
            item_list: [{ type: 1, text_item: { text: part } }]
          }
        },
        c.token
      )
      if (j.ret) throw new Error(`微信发送失败：${j.ret} ${j.errmsg ?? ''}`)
    }
  }
}
