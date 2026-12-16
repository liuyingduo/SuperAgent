/**
 * 项目记忆：每个项目一个目录，按日期写工作日志。
 *   ~/Documents/玄枢/<项目名>/工作日志/2026-12-16.md   当天发生的事，逐条追加
 *   ~/Documents/玄枢/<项目名>/项目概况.md               最新状态（每次写日志时刷新）
 *   ~/Documents/玄枢/对话记忆/2026-12-16.md             主对话压缩时的摘要
 * 项目被删除后日志仍保留在磁盘上，模型可以随时翻阅。
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'

export const LOG_DIR = '工作日志'
export const CHAT_MEMORY_DIR = '对话记忆'

export const safeName = (name: string): string => name.replace(/[\\/:*?"<>|]/g, '_').trim() || '未归类'

const pad = (n: number): string => String(n).padStart(2, '0')
export const dateOf = (t: number): string => {
  const d = new Date(t)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const timeOf = (t: number): string => {
  const d = new Date(t)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export interface Overview {
  name: string
  description: string
  status: string
  createdAt: number
  tasks: { title: string; status: string; who?: string; note?: string }[]
  agents: { name: string; role: string; status: string; cwd?: string; runs?: number }[]
}

export class Journal {
  constructor(private root: () => string) {}

  private logDir(project: string): string {
    return join(this.root(), safeName(project), LOG_DIR)
  }

  /** 追加一条记录到当天的日志 */
  write(project: string, title: string, body = '', when = Date.now()): void {
    try {
      const dir = this.logDir(project)
      mkdirSync(dir, { recursive: true })
      const file = join(dir, `${dateOf(when)}.md`)
      const head = existsSync(file) ? '' : `# ${project} · ${dateOf(when)} 工作日志\n\n`
      const text = body.trim() ? `${body.trim()}\n` : ''
      appendFileSync(file, `${head}## ${timeOf(when)} · ${title}\n\n${text}\n`)
    } catch (e: any) {
      console.warn('[journal]', e?.message ?? e)
    }
  }

  /** 刷新项目概况 */
  overview(o: Overview): void {
    try {
      const dir = join(this.root(), safeName(o.name))
      mkdirSync(dir, { recursive: true })
      const done = o.tasks.filter((t) => t.status === '已完成').length
      const lines = [
        `# ${o.name}`,
        '',
        `- 状态：${o.status}`,
        `- 创建：${new Date(o.createdAt).toLocaleString('zh-CN', { hour12: false })}`,
        `- 进度：${done}/${o.tasks.length}`,
        `- 更新：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
        '',
        o.description ? `${o.description}\n` : '',
        '## 待办',
        '',
        ...(o.tasks.length ? o.tasks.map((t) => `- [${t.status === '已完成' ? 'x' : ' '}] ${t.title}（${t.status}${t.who ? ` · ${t.who}` : ''}）${t.note ? ` — ${t.note}` : ''}`) : ['（无）']),
        '',
        '## 子智能体',
        '',
        ...(o.agents.length ? o.agents.map((a) => `- ${a.name}（${a.role}）· ${a.status}${a.runs && a.runs > 1 ? ` · 第 ${a.runs} 轮` : ''}${a.cwd ? ` · 工作目录 ${a.cwd}` : ''}`) : ['（无）']),
        '',
        `工作日志按日期保存在「${LOG_DIR}」文件夹。`,
        ''
      ]
      writeFileSync(join(dir, '项目概况.md'), lines.join('\n'))
    } catch (e: any) {
      console.warn('[journal]', e?.message ?? e)
    }
  }

  /** 主对话压缩时保存摘要 */
  chatMemory(summary: string, count: number): void {
    try {
      const dir = join(this.root(), CHAT_MEMORY_DIR)
      mkdirSync(dir, { recursive: true })
      const now = Date.now()
      const file = join(dir, `${dateOf(now)}.md`)
      const head = existsSync(file) ? '' : `# 对话记忆 · ${dateOf(now)}\n\n`
      appendFileSync(file, `${head}## ${timeOf(now)} · 压缩了 ${count} 条对话\n\n${summary.trim()}\n\n`)
    } catch (e: any) {
      console.warn('[journal]', e?.message ?? e)
    }
  }

  /** 所有有日志的项目（包括已从看板删除的） */
  list(): { project: string; dates: string[]; updated: number }[] {
    const root = this.root()
    if (!existsSync(root)) return []
    const out: { project: string; dates: string[]; updated: number }[] = []
    for (const name of readdirSync(root)) {
      const dir = join(root, name, LOG_DIR)
      const chat = name === CHAT_MEMORY_DIR ? join(root, name) : ''
      const d = chat || dir
      if (!existsSync(d)) continue
      try {
        const dates = readdirSync(d)
          .filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f))
          .map((f) => f.slice(0, 10))
          .sort()
        if (dates.length) out.push({ project: name, dates, updated: statSync(d).mtimeMs })
      } catch {
        /* 忽略 */
      }
    }
    return out.sort((a, b) => b.updated - a.updated)
  }

  /** 找到最匹配的项目目录名 */
  private match(project: string): string | undefined {
    const all = this.list().map((x) => x.project)
    const q = project.trim().toLowerCase()
    return all.find((p) => p.toLowerCase() === q) ?? all.find((p) => p.toLowerCase().includes(q) || q.includes(p.toLowerCase()))
  }

  read(project: string, date?: string, maxChars = 16000): string {
    const name = this.match(project)
    if (!name) return `没有找到「${project}」的工作日志。现有：${this.list().map((x) => x.project).join('、') || '（无）'}`
    const dir = name === CHAT_MEMORY_DIR ? join(this.root(), name) : join(this.root(), name, LOG_DIR)
    const dates = this.list().find((x) => x.project === name)?.dates ?? []
    const pick = date ? dates.filter((d) => d.startsWith(date)) : dates.slice(-3)
    if (!pick.length) return `「${name}」在 ${date} 没有日志。有日志的日期：${dates.join('、')}`
    const overviewFile = join(this.root(), name, '项目概况.md')
    const parts: string[] = []
    if (!date && existsSync(overviewFile)) parts.push(readFileSync(overviewFile, 'utf8'))
    for (const d of pick) parts.push(readFileSync(join(dir, `${d}.md`), 'utf8'))
    let text = parts.join('\n---\n\n')
    if (text.length > maxChars) text = '…（较早内容已省略，可指定日期查看）\n' + text.slice(-maxChars)
    return `「${name}」日志（${pick.join('、')}；全部日期：${dates.join('、')}）\n\n${text}`
  }

  search(query: string, project?: string): string {
    const q = query.trim().toLowerCase()
    if (!q) return '请提供要查找的关键词'
    const list = this.list().filter((x) => !project || x.project === this.match(project))
    const hits: string[] = []
    for (const p of list) {
      const dir = p.project === CHAT_MEMORY_DIR ? join(this.root(), p.project) : join(this.root(), p.project, LOG_DIR)
      for (const d of [...p.dates].reverse()) {
        const lines = readFileSync(join(dir, `${d}.md`), 'utf8').split('\n')
        let section = ''
        for (const l of lines) {
          if (l.startsWith('## ')) section = l.slice(3)
          if (l.toLowerCase().includes(q)) hits.push(`[${p.project} · ${d} · ${section}] ${l.trim().slice(0, 200)}`)
          if (hits.length >= 60) break
        }
        if (hits.length >= 60) break
      }
    }
    return hits.length ? `找到 ${hits.length} 处「${query}」：\n${hits.join('\n')}` : `日志里没有找到「${query}」`
  }
}
