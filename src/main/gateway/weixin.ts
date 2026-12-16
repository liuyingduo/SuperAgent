/**
 * 微信：腾讯官方 iLink 机器人协议（openclaw-weixin 同款）。
 * 扫码绑定后，用户在微信里与「机器人」单聊；长轮询收消息，无需公网地址。
 * 协议文档：https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol.md
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'crypto'
import { readFileSync } from 'fs'
import type { Adapter, AdapterHooks, Inbound, InboundMedia, OutFile } from './types'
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

// ───────────────────────── 媒体（CDN + AES-128-ECB） ─────────────────────────
const CDN = 'https://novac2c.cdn.weixin.qq.com/c2c'

export function aesEcbEncrypt(buf: Buffer, key: Buffer): Buffer {
  const c = createCipheriv('aes-128-ecb', key, null)
  return Buffer.concat([c.update(buf), c.final()])
}

export function aesEcbDecrypt(buf: Buffer, key: Buffer): Buffer {
  const d = createDecipheriv('aes-128-ecb', key, null)
  return Buffer.concat([d.update(buf), d.final()])
}

/** media.aes_key 是 base64：解出来要么是 16 字节原始密钥，要么是 32 位十六进制字符串 */
export function parseAesKey(b64: string): Buffer {
  const raw = Buffer.from(b64, 'base64')
  if (raw.length === 16) return raw
  const hex = raw.toString('ascii')
  if (/^[0-9a-fA-F]{32}$/.test(hex)) return Buffer.from(hex, 'hex')
  throw new Error('无法识别的微信媒体密钥')
}

async function cdnDownload(media: any): Promise<Buffer> {
  const url = media?.full_url || (media?.encrypt_query_param ? `${CDN}/download?encrypted_query_param=${encodeURIComponent(media.encrypt_query_param)}` : '')
  if (!url) throw new Error('微信媒体缺少下载地址')
  const r = await fetch(url)
  if (!r.ok) throw new Error(`微信媒体下载失败（${r.status}）`)
  return Buffer.from(await r.arrayBuffer())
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
    const media: InboundMedia[] = []
    for (const it of m.item_list ?? []) {
      if (it.type === 1 && it.text_item?.text) parts.push(it.text_item.text)
      else if (it.type === 2 && it.image_item) {
        const img = it.image_item
        media.push({
          kind: 'image',
          fetch: async () => {
            const buf = await cdnDownload(img.media)
            if (img.aeskey) return aesEcbDecrypt(buf, Buffer.from(img.aeskey, 'hex'))
            if (img.media?.aes_key) return aesEcbDecrypt(buf, parseAesKey(img.media.aes_key))
            return buf
          }
        })
      } else if (it.type === 3) {
        // 语音是 SILK 编码，微信已附带转写
        const v = it.voice_item ?? {}
        media.push({ kind: 'voice', transcript: v.text, name: '语音.silk' })
      } else if (it.type === 4 || it.type === 5) {
        const f = it.type === 4 ? it.file_item : it.video_item
        const key = f?.media?.aes_key
        media.push({
          kind: it.type === 4 ? 'file' : 'video',
          name: it.type === 4 ? f?.file_name : '视频.mp4',
          fetch: key ? async () => aesEcbDecrypt(await cdnDownload(f.media), parseAesKey(key)) : undefined
        })
      }
    }
    const text = parts.join('\n').trim()
    if (!text && !media.length) return
    hooks.onMessage({
      msgId: `${from}:${m.message_id ?? m.seq ?? Date.now()}`,
      chatId: from,
      senderId: from,
      senderName: from === this.creds?.userId ? '我（微信）' : `微信用户 ${from.slice(-6)}`,
      isGroup: false,
      text,
      media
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
    for (const part of chunks(plainText(text), 1800)) await this.sendItem(chatId, { type: 1, text_item: { text: part } })
  }

  private async sendItem(chatId: string, item: Record<string, unknown>): Promise<void> {
    const c = this.creds
    if (!c) throw new Error('微信未连接')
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
          item_list: [item]
        }
      },
      c.token
    )
    if (j.ret) throw new Error(`微信发送失败：${j.ret} ${j.errmsg ?? ''}`)
  }

  /** 图片 / 视频 / 文件：本地 AES 加密 → 上传 CDN → 发消息。微信机器人不支持发语音 */
  async sendFile(chatId: string, f: OutFile): Promise<void> {
    const c = this.creds
    if (!c) throw new Error('微信未连接')
    const plain = readFileSync(f.path)
    const key = randomBytes(16)
    const filekey = randomBytes(16).toString('hex')
    const cipher = aesEcbEncrypt(plain, key)
    const kind = f.kind === 'image' ? 'image' : f.kind === 'video' ? 'video' : 'file'
    const up = await postJson(
      c.baseUrl,
      '/ilink/bot/getuploadurl',
      {
        filekey,
        media_type: kind === 'image' ? 1 : kind === 'video' ? 2 : 3,
        to_user_id: chatId,
        rawsize: plain.length,
        rawfilemd5: createHash('md5').update(plain).digest('hex'),
        filesize: cipher.length,
        no_need_thumb: true,
        aeskey: key.toString('hex')
      },
      c.token
    )
    const url = up.upload_full_url?.trim() || (up.upload_param ? `${CDN}/upload?encrypted_query_param=${encodeURIComponent(up.upload_param)}&filekey=${encodeURIComponent(filekey)}` : '')
    if (!url) throw new Error(`微信获取上传地址失败：${up.ret ?? ''} ${up.errmsg ?? ''}`)
    let param = ''
    let lastErr: unknown
    for (let i = 0; i < 3 && !param; i++) {
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(cipher) })
        if (r.status >= 400 && r.status < 500) throw Object.assign(new Error(`微信 CDN 上传失败（${r.status}）：${r.headers.get('x-error-message') ?? ''}`), { fatal: true })
        param = (r.status === 200 && r.headers.get('x-encrypted-param')) || ''
        if (!param) lastErr = new Error(`微信 CDN 上传失败（${r.status}）`)
      } catch (e: any) {
        if (e?.fatal) throw e
        lastErr = e
      }
    }
    if (!param) throw lastErr instanceof Error ? lastErr : new Error('微信 CDN 上传失败')
    const media = { encrypt_query_param: param, aes_key: Buffer.from(key.toString('hex')).toString('base64'), encrypt_type: 1 }
    if (kind === 'image') await this.sendItem(chatId, { type: 2, image_item: { media, mid_size: cipher.length } })
    else if (kind === 'video') await this.sendItem(chatId, { type: 5, video_item: { media, video_size: cipher.length } })
    else await this.sendItem(chatId, { type: 4, file_item: { media, file_name: f.name, len: String(plain.length) } })
  }
}
