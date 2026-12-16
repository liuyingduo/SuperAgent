import { useMemo, useState } from 'react'
import { Check, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import type { BoardState, Project, Task, TaskStatus } from '../../../shared/types'
import { api } from '../api'
import { colorOf } from '../../../shared/palette'
import { Constellation } from './Constellation'
import { ago, pad2 } from '../util'

interface Props {
  board: BoardState
  focusProject: string | null
  onAgent: (id: string) => void
}

const NEXT: Record<TaskStatus, TaskStatus> = { todo: 'doing', doing: 'done', done: 'todo' }

export function RightSidebar({ board, focusProject, onAgent }: Props) {
  const { projects, tasks, agents } = board
  const open = tasks.filter((t) => t.status !== 'done').length
  const ordered = useMemo(() => {
    const rank = (p: Project): number => (p.status === 'active' ? 0 : p.status === 'paused' ? 1 : 2)
    const list = [...projects].sort((a, b) => rank(a) - rank(b))
    if (!focusProject) return list
    return [...list.filter((p) => p.id === focusProject), ...list.filter((p) => p.id !== focusProject)]
  }, [projects, focusProject])

  const feed = useMemo(
    () =>
      agents
        .flatMap((a) => a.log.slice(-4).map((l) => ({ ...l, agent: a })))
        .sort((x, y) => y.t - x.t)
        .slice(0, 4),
    [agents]
  )

  return (
    <aside className="side side-right">
      <div className="side-scroll">
        <header className="sec-head">
          <span className="sec-title">待办</span>
          <span className="sec-meta">TASKS · {pad2(open)} OPEN</span>
        </header>
        {projects.length === 0 && <p className="empty">项目与待办会在这里汇总。</p>}
        {ordered.map((p) => (
          <TodoGroup key={p.id} p={p} board={board} dim={!!focusProject && focusProject !== p.id} onAgent={onAgent} />
        ))}
      </div>

      <div className="pulse-panel">
        <header className="sec-head">
          <span className="sec-title">灵枢动态</span>
          <span className="sec-meta">LIVE</span>
          <i className="live-dot" />
        </header>
        <Constellation agents={agents} />
        <ul className="feed">
          {feed.length === 0 && <li className="feed-empty">万籁俱寂，静候差遣</li>}
          {feed.map((f) => (
            <li key={f.agent.id + f.t} onClick={() => onAgent(f.agent.id)}>
              <i style={{ background: colorOf(f.agent.color).hex }} />
              <b>{f.agent.name}</b>
              <span>{f.text}</span>
              <time>{ago(f.t)}</time>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  )
}

const ord = (s: TaskStatus): number => ({ doing: 0, todo: 1, done: 2 })[s]

function TodoGroup({ p, board, dim, onAgent }: { p: Project; board: BoardState; dim: boolean; onAgent: (id: string) => void }) {
  const { tasks, agents } = board
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  const [collapsed, setCollapsed] = useState(p.status === 'done')
  const ts = tasks.filter((t) => t.projectId === p.id)
  const c = colorOf(p.color).hex
  const done = ts.filter((t) => t.status === 'done').length
  const sorted = [...ts].sort((a, b) => ord(a.status) - ord(b.status))
  const finished = p.status === 'done'
  const ready = !finished && ts.length > 0 && done === ts.length

  const add = (): void => {
    if (draft.trim()) void api.addTask(p.id, draft)
    setDraft('')
    setAdding(false)
  }

  return (
    <div className={`todo-group ${dim ? 'dim' : ''} ${finished ? 'finished' : ''} ${ready ? 'ready' : ''}`} style={{ ['--c' as string]: c }}>
      <div className="todo-head">
        <i className="tick" style={{ background: c }} />
        <span className="todo-pname" onClick={() => setCollapsed(!collapsed)}>
          {p.name}
        </span>
        {finished && <span className="badge">已完成</span>}
        {ready && <span className="badge glow">待收尾</span>}
        <em>
          {done}/{ts.length}
        </em>
        <span className="row-actions">
          {!finished && (
            <button title="添加待办" onClick={() => (setCollapsed(false), setAdding(true))}>
              <Plus size={12} strokeWidth={1.6} />
            </button>
          )}
          <button title={finished ? '重新打开项目' : '标记项目完成'} onClick={() => api.updateProject(p.id, { status: finished ? 'active' : 'done' })}>
            {finished ? <RotateCcw size={11} strokeWidth={1.6} /> : <Check size={12} strokeWidth={1.8} />}
          </button>
          <button
            className="danger"
            title="删除项目"
            onClick={() => {
              const names = agents.filter((x) => x.projectId === p.id).map((x) => x.name)
              const extra = names.length ? `\n子智能体 ${names.join('、')} 会一并遣散。` : ''
              if (confirm(`删除项目「${p.name}」及其 ${ts.length} 项待办？${extra}\n（磁盘上已生成的文件会保留）`)) void api.deleteProject(p.id)
            }}
          >
            <Trash2 size={11} strokeWidth={1.6} />
          </button>
        </span>
      </div>
      {!collapsed && (
        <ul>
          {sorted.map((t) => (
            <TodoRow key={t.id} t={t} who={agents.find((a) => a.id === t.assigneeId)} onAgent={onAgent} />
          ))}
          {adding && (
            <li className="todo adding">
              <span className="check ghost-check" />
              <input
                autoFocus
                value={draft}
                placeholder="新的待办，回车添加"
                onChange={(e) => setDraft(e.target.value)}
                onBlur={add}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) add()
                  if (e.key === 'Escape') (setDraft(''), setAdding(false))
                }}
              />
            </li>
          )}
          {ts.length === 0 && !adding && <li className="todo-empty">暂无待办</li>}
        </ul>
      )}
    </div>
  )
}

function TodoRow({ t, who, onAgent }: { t: Task; who?: BoardState['agents'][number]; onAgent: (id: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(t.title)
  const save = (): void => {
    setEditing(false)
    if (title.trim() && title.trim() !== t.title) void api.updateTask(t.id, { title })
    else setTitle(t.title)
  }
  return (
    <li className={`todo ${t.status} ${t.note ? 'returned' : ''}`}>
      <button className="check" onClick={() => api.updateTask(t.id, { status: NEXT[t.status] })} title="切换状态：待办 → 进行中 → 已完成">
        <svg viewBox="0 0 16 16">
          <circle cx="8" cy="8" r="6.2" className="ring" />
          <circle cx="8" cy="8" r="6.2" className="arc" />
          <path d="M5 8.3 7.1 10.3 11 6" className="tickmark" />
        </svg>
      </button>
      <div className="todo-main">
        {editing ? (
          <input
            autoFocus
            className="todo-edit"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) save()
              if (e.key === 'Escape') (setTitle(t.title), setEditing(false))
            }}
          />
        ) : (
          <span className="todo-title" onDoubleClick={() => setEditing(true)} title="双击修改">
            {t.title}
          </span>
        )}
        {t.note && t.status !== 'done' && <span className="todo-note">{t.note}</span>}
      </div>
      {who && (
        <span className="who" onClick={() => onAgent(who.id)} style={{ color: colorOf(who.color).hex }}>
          {who.name}
        </span>
      )}
      <button className="todo-del" title="删除待办" onClick={() => api.deleteTask(t.id)}>
        <X size={11} strokeWidth={1.6} />
      </button>
    </li>
  )
}
