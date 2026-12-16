import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Brain, Mic, Square } from 'lucide-react'
import type { ContextInfo } from '../../../shared/types'

interface Props {
  busy: boolean
  voiceOn: boolean
  thinking: boolean
  model: string
  context?: ContextInfo
  onCompact?: () => void
  onSend: (text: string) => void
  onStop: () => void
  onVoice: () => void
  onThinking: () => void
}

export function Composer({ busy, voiceOn, thinking, model, context, onCompact, onSend, onStop, onVoice, onThinking }: Props) {
  const [text, setText] = useState('')
  const ta = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = ta.current
    if (!el) return
    if (!text) {
      el.style.height = ''
      return
    }
    el.style.height = '0px'
    el.style.height = Math.min(180, el.scrollHeight) + 'px'
  }, [text])

  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      if (e.key === '/' && document.activeElement?.tagName !== 'TEXTAREA' && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault()
        ta.current?.focus()
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  const submit = (): void => {
    const v = text.trim()
    if (!v) return
    onSend(v)
    setText('')
  }

  return (
    <div className={`composer ${voiceOn ? 'voice' : ''}`}>
      <button className={`c-btn mic ${voiceOn ? 'on' : ''}`} onClick={onVoice} title={voiceOn ? '结束语音对话' : '开始语音对话'}>
        {voiceOn ? (
          <span className="bars">
            <i />
            <i />
            <i />
            <i />
          </span>
        ) : (
          <Mic size={17} strokeWidth={1.5} />
        )}
      </button>
      <textarea
        ref={ta}
        rows={1}
        value={text}
        placeholder={voiceOn ? '语音对话中 · 也可以直接输入' : '吩咐玄枢…'}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          }
        }}
      />
      <div className="c-right">
        <button className={`chip ${thinking ? 'on' : ''}`} onClick={onThinking} title="主对话深度思考">
          <Brain size={13} strokeWidth={1.5} />
          深思
        </button>
        {context && <ContextMeter c={context} onCompact={onCompact} />}
        <span className="model">{model}</span>
        {busy ? (
          <button className="c-send stop" onClick={onStop} title="停止">
            <Square size={12} fill="currentColor" />
          </button>
        ) : (
          <button className={`c-send ${text.trim() ? 'ready' : ''}`} onClick={submit} title="发送 (Enter)">
            <ArrowUp size={17} strokeWidth={2} />
          </button>
        )}
      </div>
    </div>
  )
}

function ContextMeter({ c, onCompact }: { c: ContextInfo; onCompact?: () => void }) {
  const pct = c.window ? Math.min(100, (c.used / c.window) * 100) : 0
  const fmt = (n: number): string => (n >= 10000 ? `${(n / 10000).toFixed(1)}万` : String(n))
  const tip = c.compacting
    ? '正在压缩早期对话…'
    : `上下文 ${c.exact ? '' : '约 '}${fmt(c.used)} / ${fmt(c.window)} tokens（${pct.toFixed(1)}%）\n到 90% 自动压缩早期对话${c.compacted ? `；已压缩 ${c.compacted} 条` : ''}\n点击立即压缩`
  const r = 6.5
  const len = 2 * Math.PI * r
  return (
    <button className={`ctx-meter ${pct >= 75 ? 'warm' : ''} ${c.compacting ? 'busy' : ''}`} title={tip} onClick={() => !c.compacting && onCompact?.()}>
      <svg viewBox="0 0 16 16">
        <circle cx="8" cy="8" r={r} className="track" />
        <circle cx="8" cy="8" r={r} className="fill" strokeDasharray={`${(len * Math.max(pct, c.used ? 1.5 : 0)) / 100} ${len}`} />
      </svg>
      <span>{c.compacting ? '压缩中' : `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`}</span>
    </button>
  )
}
