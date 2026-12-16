import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useState } from 'react'
import { ArrowUp, FileText, FolderOpen, Square, Trash2, X } from 'lucide-react'
import { basename } from '../util'
import { ENGINE } from './LeftSidebar'
import type { BoardState } from '../../../shared/types'
import { colorOf } from '../../../shared/palette'
import { api } from '../api'
import { AGENT_STATUS } from '../util'

export function AgentDrawer({ id, board, onClose }: { id: string; board: BoardState; onClose: () => void }) {
  const a = board.agents.find((x) => x.id === id)
  if (!a) return null
  const c = colorOf(a.color)
  const p = board.projects.find((x) => x.id === a.projectId)
  const tasks = board.tasks.filter((t) => a.taskIds.includes(t.id))
  const live = a.status === 'working' || a.status === 'thinking'

  return (
    <div className="drawer-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="drawer" style={{ ['--c' as string]: c.hex }}>
        <header>
          <span className={`sigil big st-${a.status}`}>
            <i />
          </span>
          <div className="d-title">
            <h2>{a.name}</h2>
            <p>
              {a.role} · <span style={{ color: c.hex }}>{c.name}</span>
              {(a.runs ?? 1) > 1 && <> · 第 {a.runs} 轮</>}
            </p>
          </div>
          <button className="icon" onClick={onClose}>
            <X size={16} strokeWidth={1.4} />
          </button>
        </header>

        <div className="d-meta">
          <div>
            <em>状态</em>
            <b>{AGENT_STATUS[a.status]}</b>
          </div>
          <div>
            <em>项目</em>
            <b>{p?.name ?? '—'}</b>
          </div>
          <div>
            <em>{a.engine ? '引擎' : '用量'}</em>
            <b>{a.engine ? ENGINE[a.engine] : a.tokens ? `${(a.tokens / 1000).toFixed(1)}k` : '—'}</b>
          </div>
        </div>

        <div className="d-scroll">
          <section>
            <h4>此刻</h4>
            <p className="d-now">
              {a.activity}
              {live && <span className="ellipsis" />}
            </p>
          </section>

          {a.cwd && (
            <section>
              <h4>工作目录</h4>
              <p className="d-cwd" onClick={() => api.openPath(a.cwd!)}>
                <FolderOpen size={13} strokeWidth={1.4} />
                {a.cwd}
              </p>
            </section>
          )}

          {tasks.length > 0 && (
            <section>
              <h4>负责的待办</h4>
              <ul className="d-tasks">
                {tasks.map((t) => (
                  <li key={t.id} className={t.status}>
                    <i />
                    <span>
                      {t.title}
                      {t.note && t.status !== 'done' && <em>{t.note}</em>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {a.files.length > 0 && p && (
            <section>
              <h4>交付物</h4>
              <ul className="d-files">
                {a.files.map((f) => (
                  <li key={f} onClick={() => api.openFile(p.id, f)}>
                    <FileText size={14} strokeWidth={1.4} />
                    <span title={f}>{basename(f)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {a.output && (
            <section>
              <h4>成果总结</h4>
              <div className="md small">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{a.output}</ReactMarkdown>
              </div>
            </section>
          )}

          <section>
            <h4>工作轨迹</h4>
            <ol className="timeline">
              {[...a.log].reverse().map((l, i) => (
                <li key={i} className={`tl-${l.kind}`}>
                  <time>{new Date(l.t).toLocaleTimeString('zh-CN', { hour12: false })}</time>
                  <span title={l.text}>{l.text}</span>
                </li>
              ))}
            </ol>
          </section>

          {a.instructions && (
            <section>
              <h4>玄枢的指令</h4>
              <p className="d-ins">{a.instructions}</p>
            </section>
          )}
        </div>

        <footer>
          {!live && <FollowUp id={a.id} name={a.name} />}
          {live ? (
            <button className="ghost" onClick={() => api.stopAgent(a.id)}>
              <Square size={12} strokeWidth={1.6} /> 叫停
            </button>
          ) : (
            <button
              className="ghost danger"
              onClick={() => {
                void api.removeAgent(a.id)
                onClose()
              }}
            >
              <Trash2 size={13} strokeWidth={1.5} /> 遣散
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}

function FollowUp({ id, name }: { id: string; name: string }) {
  const [text, setText] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; detail: string } | null>(null)
  const send = async (): Promise<void> => {
    if (!text.trim()) return
    const r = await api.continueAgent(id, text)
    setMsg(r)
    if (r.ok) setText('')
  }
  return (
    <div className="follow">
      <textarea
        rows={2}
        value={text}
        placeholder={`让${name}接着做：返工、补充或继续未完成的待办…`}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            void send()
          }
        }}
      />
      <button className={`c-send ${text.trim() ? 'ready' : ''}`} onClick={send} title="继续工作">
        <ArrowUp size={15} strokeWidth={2} />
      </button>
      {msg && !msg.ok && <span className="follow-err">{msg.detail}</span>}
    </div>
  )
}
