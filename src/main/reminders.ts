/**
 * 定时提醒 / 定时任务。
 * 用轮询而不是长 setTimeout：电脑睡眠唤醒后也能立刻补上到点的提醒。
 */
import type { Reminder, ReminderRepeat } from '../shared/types'
import type { Store } from './store'
import { uid } from './store'

const TICK_MS = 15_000
/** 重复提醒错过太久（应用没开）就不补发了，直接排到下一次 */
const STALE_MS = 12 * 3600_000
const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六']

export const REPEAT_CN: Record<ReminderRepeat, string> = {
  none: '一次',
  hourly: '每小时',
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周',
  monthly: '每月'
}

/** 解析时间：「2026-12-17 10:00」「2026-12-17T10:00:00」「10:00」（今天已过则明天）；或 in_minutes */
export function parseWhen(when?: string, inMinutes?: number, now = Date.now()): number {
  if (inMinutes !== undefined && Number.isFinite(inMinutes) && inMinutes > 0) return now + Math.round(inMinutes * 60_000)
  const s = String(when ?? '').trim()
  if (!s) throw new Error('请给出提醒时间（when 或 in_minutes）')
  let m = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T]+(\d{1,2})[:：点](\d{1,2})?(?::(\d{1,2}))?)?/)
  if (m) {
    const d = new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 9, m[5] ? +m[5] : 0, m[6] ? +m[6] : 0)
    if (isNaN(d.getTime())) throw new Error(`看不懂这个时间：${s}`)
    return d.getTime()
  }
  m = s.match(/^(\d{1,2})[:：点](\d{1,2})?$/)
  if (m) {
    const d = new Date(now)
    d.setHours(+m[1], m[2] ? +m[2] : 0, 0, 0)
    if (d.getTime() <= now) d.setDate(d.getDate() + 1)
    return d.getTime()
  }
  throw new Error(`看不懂这个时间：${s}（请用「YYYY-MM-DD HH:mm」）`)
}

/** 从 at 起按重复规则推到 now 之后的下一次 */
export function nextAt(at: number, repeat: ReminderRepeat, now = Date.now()): number {
  if (repeat === 'none') return at
  const d = new Date(at)
  let guard = 0
  while (d.getTime() <= now && guard++ < 100000) {
    if (repeat === 'hourly') d.setHours(d.getHours() + 1)
    else if (repeat === 'daily') d.setDate(d.getDate() + 1)
    else if (repeat === 'weekly') d.setDate(d.getDate() + 7)
    else if (repeat === 'monthly') d.setMonth(d.getMonth() + 1)
    else if (repeat === 'weekdays') {
      do d.setDate(d.getDate() + 1)
      while (d.getDay() === 0 || d.getDay() === 6)
    }
  }
  return d.getTime()
}

export function fmtWhen(ms: number, now = Date.now()): string {
  const d = new Date(ms)
  const t = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const day0 = new Date(now)
  day0.setHours(0, 0, 0, 0)
  const diff = Math.floor((new Date(d).setHours(0, 0, 0, 0) - day0.getTime()) / 86400_000)
  const rel = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : ''
  const date = `${d.getFullYear() !== day0.getFullYear() ? d.getFullYear() + '年' : ''}${d.getMonth() + 1}月${d.getDate()}日`
  return `${rel ? rel + ' ' : ''}${date} 周${WEEK_CN[d.getDay()]} ${t}`
}

export class Reminders {
  private timer: NodeJS.Timeout | null = null

  constructor(
    private store: Store,
    /** late：触发时已经超过原定时间 5 分钟以上（多半是电脑睡眠或应用没开） */
    private fire: (r: Reminder, late: boolean) => void
  ) {}

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.tick(), TICK_MS)
    // 启动时先补一次错过的
    setTimeout(() => this.tick(), 3000)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  list(): Reminder[] {
    return [...this.store.data.reminders].sort((a, b) => a.at - b.at)
  }

  add(r: Omit<Reminder, 'id' | 'createdAt'>): Reminder {
    const now = Date.now()
    if (r.at <= now - 60_000 && r.repeat === 'none') throw new Error(`这个时间已经过去了：${fmtWhen(r.at)}`)
    const full: Reminder = { ...r, at: r.repeat === 'none' ? r.at : nextAt(r.at, r.repeat, now - 1), id: uid(), createdAt: now }
    this.store.mutate((d) => d.reminders.push(full))
    return full
  }

  cancel(id: string): Reminder | undefined {
    const r = this.store.data.reminders.find((x) => x.id === id)
    if (r) this.store.mutate((d) => (d.reminders = d.reminders.filter((x) => x.id !== id)))
    return r
  }

  update(id: string, patch: Partial<Pick<Reminder, 'text' | 'at' | 'repeat' | 'kind'>>): Reminder {
    const r = this.store.data.reminders.find((x) => x.id === id)
    if (!r) throw new Error('提醒不存在')
    this.store.mutate(() => Object.assign(r, patch))
    return r
  }

  tick(now = Date.now()): void {
    const due = this.store.data.reminders.filter((r) => r.at <= now)
    if (!due.length) return
    for (const r of due) {
      const overdue = now - r.at
      const stale = r.repeat !== 'none' && overdue > STALE_MS
      if (!stale) {
        try {
          this.fire({ ...r }, overdue > 5 * 60_000)
        } catch (e: any) {
          console.warn('[reminder]', e?.message ?? e)
        }
      }
      this.store.mutate((d) => {
        if (r.repeat === 'none') d.reminders = d.reminders.filter((x) => x.id !== r.id)
        else {
          r.firedAt = now
          r.at = nextAt(r.at, r.repeat, now)
        }
      })
    }
  }
}
