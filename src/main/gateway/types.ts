import type { ChannelId, ChannelStatus } from '../../shared/types'

/** 渠道收到的一条文字消息（已归一化） */
export interface Inbound {
  /** 去重用 */
  msgId: string
  /** 回复目标：单聊为对方 id，群聊为群 id */
  chatId: string
  senderId: string
  senderName: string
  isGroup: boolean
  text: string
  /** 附带的图片 / 语音 / 文件 / 视频 */
  media?: InboundMedia[]
  /** 平台相关的回复上下文 */
  ctx?: unknown
}

export interface InboundMedia {
  kind: 'image' | 'voice' | 'file' | 'video'
  /** 文件名（如有） */
  name?: string
  /** 平台已给出的语音转写 */
  transcript?: string
  /** 下载并解密，得到原始内容 */
  fetch?: () => Promise<Buffer>
}

export interface OutFile {
  path: string
  kind: 'image' | 'file' | 'video' | 'voice'
  name: string
  size?: number
  /** 语音时长（毫秒） */
  durationMs?: number
}

export interface AdapterHooks {
  onMessage(m: Inbound): void
  onStatus(s: ChannelStatus): void
  log(msg: string): void
}

export interface Adapter {
  readonly id: ChannelId
  start(creds: Record<string, string>, hooks: AdapterHooks): Promise<void>
  stop(): Promise<void>
  /** 回复某条消息（优先使用平台的「回复」能力） */
  reply(m: Inbound, text: string): Promise<void>
  /** 主动发送到某个聊天（用于子智能体完成后的回报） */
  send(chatId: string, text: string): Promise<void>
  /** 正在处理时的提示（可选）：返回结束函数 */
  typing?(m: Inbound): Promise<() => void>
  /** 发送图片 / 文件 / 视频 / 语音；回复某条消息时带上 m */
  sendFile?(chatId: string, f: OutFile, m?: Inbound): Promise<void>
  /** 能发原生语音消息 */
  readonly voiceReply?: boolean
}

/** Markdown 表格转成一行一条，手机上比一堆竖线好读 */
export function tablesToLists(md: string): string {
  return md.replace(/(^\|.*\|[ \t]*\n\|[\s:|-]+\|[ \t]*\n(?:\|.*\|[ \t]*(?:\n|$))*)/gm, (block) => {
    const rows = block
      .trim()
      .split('\n')
      .map((r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()))
    const head = rows[0]
    const body = rows.slice(2)
    if (!head?.length || !body.length) return block
    return (
      body
        .map((r) =>
          head.length <= 2
            ? `· ${r[0]}${r[1] ? '：' + r[1] : ''}`
            : `· ${r[0]}\n${head
                .slice(1)
                .map((h, i) => `  ${h}：${r[i + 1] ?? ''}`)
                .join('\n')}`
        )
        .join('\n') + '\n'
    )
  })
}

/** 把 Markdown 转成适合 IM 纯文本展示的样子（微信等只能发纯文字的渠道） */
export function plainText(md: string): string {
  return tablesToLists(md)
    .replace(/```[a-z]*\n?([\s\S]*?)```/g, (_m, code: string) => code.replace(/\n$/, ''))
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s{0,3}#{1,2}\s+(.+)$/gm, '【$1】')
    .replace(/^\s{0,3}#{3,6}\s+(.+)$/gm, '▍$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/^\s*>\s?/gm, '｜')
    .replace(/^(\s*)[-*+]\s+\[[xX]\]\s+/gm, '$1☑ ')
    .replace(/^(\s*)[-*+]\s+\[ \]\s+/gm, '$1☐ ')
    .replace(/^(\s*)[-*+]\s+/gm, '$1· ')
    .replace(/^\s*([-*_])\1{2,}\s*$/gm, '──────')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '[图片 $1]')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, t: string, u: string) => (t === u ? u : `${t}（${u}）`))
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 按长度切分长消息，尽量在段落处断开 */
export function chunks(text: string, max = 1800): string[] {
  const out: string[] = []
  let rest = text
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max)
    if (cut < max * 0.5) cut = max
    out.push(rest.slice(0, cut))
    rest = rest.slice(cut).replace(/^\n+/, '')
  }
  if (rest) out.push(rest)
  return out
}
