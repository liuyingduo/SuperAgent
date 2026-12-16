import { useEffect, useRef } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { ChatMessage } from '../../../shared/types'
import { colorOf } from '../../../shared/palette'

export interface Streaming {
  id: string
  content: string
  tools: string[]
  thinking: boolean
}

interface Props {
  messages: ChatMessage[]
  streaming: Streaming | null
  error: string | null
}

export function Chat({ messages, streaming, error }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  useEffect(() => {
    const el = box.current
    if (el && stick.current) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [messages, streaming?.content, streaming?.tools.length, error])

  return (
    <div
      className="chat"
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
      }}
    >
      <div className="chat-inner">
        {messages.map((m) => (
          <Message key={m.id} m={m} />
        ))}
        {streaming && (
          <div className="msg assistant streaming">
            {streaming.tools.length > 0 && <Tools list={streaming.tools} />}
            {streaming.content ? (
              <div className="md">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{streaming.content}</ReactMarkdown>
                <span className="caret" />
              </div>
            ) : (
              <div className="pondering">
                <i />
                <i />
                <i />
                <span>{streaming.thinking ? '运筹中' : '落笔中'}</span>
              </div>
            )}
          </div>
        )}
        {error && <div className="msg error">{error}</div>}
      </div>
    </div>
  )
}

const VIA_CN = { feishu: '飞书', dingtalk: '钉钉', wecom: '企业微信', weixin: '微信' } as const

function Message({ m }: { m: ChatMessage }) {
  if (m.role === 'note') {
    const c = colorOf(m.color).hex
    return (
      <div className="msg note">
        <span className="rule" />
        <p>
          <i style={{ background: c, boxShadow: `0 0 8px ${c}` }} />
          {m.content}
        </p>
        <span className="rule" />
      </div>
    )
  }
  if (m.role === 'user') {
    return (
      <div className="msg user">
        {m.via && <span className="via">{VIA_CN[m.via.channel]} · {m.via.name}</span>}
        {m.sky && <span className="via">Sky · 语音</span>}
        <div className="bubble">{m.content}</div>
      </div>
    )
  }
  return (
    <div className="msg assistant">
      {m.via && <span className="via">已回复到{VIA_CN[m.via.channel]}</span>}
      {m.sky && <span className="via">Sky · 在屏幕上操作</span>}
      {m.tools && m.tools.length > 0 && <Tools list={m.tools} />}
      <div className="md">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
      </div>
    </div>
  )
}

function Tools({ list }: { list: string[] }) {
  return (
    <div className="tools">
      {list.map((t, i) => (
        <span key={i} className="tool" style={{ animationDelay: `${i * 60}ms` }}>
          <i />
          {t}
        </span>
      ))}
    </div>
  )
}
