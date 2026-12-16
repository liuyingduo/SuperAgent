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
  /** 平台相关的回复上下文 */
  ctx?: unknown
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
}

/** 把 Markdown 转成适合 IM 纯文本展示的样子 */
export function plainText(md: string): string {
  return md
    .replace(/```[a-z]*\n?([\s\S]*?)```/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '· ')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1（$2）')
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
