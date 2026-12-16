import { useEffect, useMemo, useState } from 'react'
import { AlarmClock, Check, Plus, Repeat, RotateCcw, Sparkles, Trash2, X } from 'lucide-react'
import type { BoardState, Project, Reminder, ReminderRepeat, Task, TaskStatus } from '../../../shared/types'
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
        {board.reminders?.length > 0 && <Reminders list={board.reminders} />}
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

const REPEAT_CN: Record<ReminderRepeat, string> = { none: '', hourly: '每小时', daily: '每天', weekdays: '工作日', weekly: '每周', monthly: '每月' }
const CH_CN: Record<string, string> = { weixin: '微信', feishu: '飞书', dingtalk: '钉钉', wecom: '企业微信' }
const WEEK = ['日', '一', '二', '三', '四', '五', '六']

function when(ms: number, now: number): { day: string; time: string; left: string } {
  const d = new Date(ms)
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  const day0 = new Date(now).setHours(0, 0, 0, 0)
  const diff = Math.round((new Date(ms).setHours(0, 0, 0, 0) - day0) / 86400_000)
  const day = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : `${d.getMonth() + 1}月${d.getDate()}日 周${WEEK[d.getDay()]}`
  const m = Math.max(0, Math.round((ms - now) / 60_000))
  const left = m < 1 ? '即将' : m < 60 ? `${m} 分钟后` : m < 48 * 60 ? `${Math.floor(m / 60)} 小时${m % 60 && m < 600 ? ` ${m % 60} 分` : ''}后` : `${Math.round(m / 1440)} 天后`
  return { day, time, left }
}

/** 定时提醒 / 定时任务 */
function Reminders({ list }: { list: Reminder[] }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const sorted = [...list].sort((a, b) => a.at - b.at)
  return (
    <section className="rem">
      <header className="sec-head">
        <span className="sec-title">定时</span>
        <span className="sec-meta">SCHEDULE · {pad2(list.length)}</span>
      </header>
      <ul className="rem-list">
        {sorted.map((r) => {
          const w = when(r.at, now)
          return (
            <li key={r.id} className={`rem-row ${r.kind}`} title={r.text}>
              <span className="rem-ico">{r.kind === 'task' ? <Sparkles size={12} strokeWidth={1.6} /> : <AlarmClock size={12} strokeWidth={1.6} />}</span>
              <span className="rem-main">
                <span className="rem-text">{r.text}</span>
                <span className="rem-meta">
                  <b>
                    {w.day} {w.time}
                  </b>
                  {r.repeat !== 'none' && (
                    <i>
                      <Repeat size={9} strokeWidth={1.8} />
                      {REPEAT_CN[r.repeat]}
                    </i>
                  )}
                  {r.via && <i>{CH_CN[r.via.channel]}</i>}
                  <em>{w.left}</em>
                </span>
              </span>
              <button className="todo-del" title={r.kind === 'task' ? '取消定时任务' : '取消提醒'} onClick={() => void api.cancelReminder(r.id)}>
                <X size={11} strokeWidth={1.6} />
              </button>
            </li>
          )
        })}
      </ul>
    </section>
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
