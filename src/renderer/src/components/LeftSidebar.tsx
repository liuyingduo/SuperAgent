import { FolderOpen, Settings2 } from 'lucide-react'
import type { BoardState } from '../../../shared/types'
import { colorOf } from '../../../shared/palette'
import { AGENT_STATUS, pad2 } from '../util'

interface Props {
  board: BoardState
  focusProject: string | null
  onFocusProject: (id: string | null) => void
  onAgent: (id: string) => void
  onSettings: () => void
  onWorkspace: () => void
}

export function LeftSidebar({ board, focusProject, onFocusProject, onAgent, onSettings, onWorkspace }: Props) {
  const { projects, tasks, agents } = board
  const activeAgents = agents.filter((a) => a.status === 'working' || a.status === 'thinking').length
  const sortedAgents = [...agents].sort((a, b) => rank(a.status) - rank(b.status) || b.updatedAt - a.updatedAt)

  return (
    <aside className="side side-left">
      <div className="side-scroll">
        <section>
          <header className="sec-head">
            <span className="sec-title">项目</span>
            <span className="sec-meta">PROJECTS · {pad2(projects.length)}</span>
          </header>
          {projects.length === 0 && <p className="empty">尚无项目。告诉玄枢你想完成的事，它会为你立项。</p>}
          <ul className="proj-list">
            {projects.map((p) => {
              const ts = tasks.filter((t) => t.projectId === p.id)
              const done = ts.filter((t) => t.status === 'done').length
              const c = colorOf(p.color).hex
              const crew = agents.filter((a) => a.projectId === p.id)
              const on = focusProject === p.id
              return (
                <li key={p.id} className={`proj ${on ? 'on' : ''} ${p.status}`} onClick={() => onFocusProject(on ? null : p.id)}>
                  <div className="proj-row">
                    <i className="dot" style={{ background: c, boxShadow: `0 0 10px ${c}` }} />
                    <span className="proj-name">{p.name}</span>
                    {p.status === 'active' && ts.length > 0 && done === ts.length && <span className="badge glow">待收尾</span>}
                    <span className="proj-count">
                      {done}/{ts.length}
                    </span>
                  </div>
                  <div className="bar">
                    <span style={{ width: `${ts.length ? (done / ts.length) * 100 : 0}%`, background: c }} />
                  </div>
                  <div className="proj-foot">
                    <span className="proj-desc">{p.status === 'paused' ? '暂停 · ' : p.status === 'done' ? '已完成 · ' : ''}{p.description}</span>
                    <span className="crew">
                      {crew.slice(0, 4).map((a) => (
                        <i key={a.id} style={{ background: colorOf(a.color).hex }} />
                      ))}
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>

        <section>
          <header className="sec-head">
            <span className="sec-title">子智能体</span>
            <span className="sec-meta">
              AGENTS · {pad2(activeAgents)}/{pad2(agents.length)}
            </span>
          </header>
          {agents.length === 0 && <p className="empty">玄枢会按需派出子智能体，它们将在这里列队。</p>}
          <ul className="agent-list">
            {sortedAgents.map((a) => {
              const c = colorOf(a.color).hex
              const p = projects.find((p) => p.id === a.projectId)
              return (
                <li key={a.id} className={`agent st-${a.status}`} onClick={() => onAgent(a.id)} style={{ ['--c' as string]: c }}>
                  <span className="sigil">
                    <i />
                  </span>
                  <div className="agent-body">
                    <div className="agent-row">
                      <span className="agent-name">{a.name}</span>
                      <span className="agent-role">{a.role}</span>
                      <span className="agent-st">{AGENT_STATUS[a.status]}</span>
                    </div>
                    <div className="agent-act">
                      {a.activity}
                      {(a.status === 'working' || a.status === 'thinking') && <span className="ellipsis" />}
                    </div>
                    {p && (
                      <div className="agent-proj">
                        {a.engine && <span className="engine">{ENGINE[a.engine]}</span>}
                        {p.name}
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      </div>

      <footer className="side-foot">
        <button className="ghost" onClick={onWorkspace} title="打开工作目录">
          <FolderOpen size={15} strokeWidth={1.4} />
          <span>工作目录</span>
        </button>
        <button className="ghost" onClick={onSettings} title="设置">
          <Settings2 size={15} strokeWidth={1.4} />
          <span>设置</span>
        </button>
      </footer>
    </aside>
  )
}

export const ENGINE: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', antigravity: 'Antigravity' }

const rank = (s: string): number => ({ working: 0, thinking: 0, idle: 1, done: 2, stopped: 3, error: 3 })[s] ?? 4
