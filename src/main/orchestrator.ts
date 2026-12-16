// 玄枢 · 主智能体与子智能体调度
import { existsSync, mkdirSync, readdirSync, rmdirSync, statSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { basename, dirname, isAbsolute, join, resolve as resolvePath } from 'path'
import { findFiles, guard, listDir, readFile, resolveUserPath } from './fstools'
import { compactThreshold, contextWindow, estimateMessages, estimateText } from './context'
import { Journal } from './journal'
import { fmtWhen, parseWhen, REPEAT_CN, Reminders } from './reminders'
import { isDeliverable, isRichDoc, readDocument } from './gateway/media'
import type { ChildProcess } from 'child_process'
import { defOf, detectCoders, killTree, prefOf, runCoder, type RunHandle } from './coders'
import { chatStream, parseArgs, type LLMMessage, type ToolDef } from './llm'
import { Store, uid } from './store'
import { pickColor } from '../shared/palette'
import type { AgentLog, ChannelId, ChatEvent, ChatMessage, ChatVia, CoderId, CoderInfo, Project, Reminder, ReminderRepeat, SubAgent, Task, TaskStatus } from '../shared/types'

type Emit = (e: ChatEvent) => void

const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolDef => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } }
})

// ───────────────────────── 主智能体工具 ─────────────────────────
const MAIN_TOOLS: ToolDef[] = [
  fn('create_project', '新建一个项目。返回项目 id。', {
    name: { type: 'string', description: '项目名称，简洁有力，不超过 12 个字' },
    description: { type: 'string', description: '项目目标与范围的一句话描述' }
  }, ['name', 'description']),
  fn('update_project', '修改项目名称、描述或状态。', {
    project_id: { type: 'string' },
    name: { type: 'string' },
    description: { type: 'string' },
    status: { type: 'string', enum: ['active', 'paused', 'done'] }
  }, ['project_id']),
  fn('delete_project', '彻底删除一个项目：其待办与子智能体一并移除（磁盘上的文件保留）。仅在用户明确要求删除时使用。', { project_id: { type: 'string' } }, ['project_id']),
  fn('add_tasks', '为项目批量添加待办任务。返回每个任务的 id。', {
    project_id: { type: 'string' },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: { title: { type: 'string', description: '动宾结构的具体任务，不超过 20 字' }, detail: { type: 'string' } },
        required: ['title']
      }
    }
  }, ['project_id', 'tasks']),
  fn('update_task', '更新任务的状态或标题。', {
    task_id: { type: 'string' },
    status: { type: 'string', enum: ['todo', 'doing', 'done'] },
    title: { type: 'string' }
  }, ['task_id']),
  fn('remove_task', '删除一个任务。', { task_id: { type: 'string' } }, ['task_id']),
  fn('spawn_agent', '派出一个子智能体去后台执行某项目下的若干任务。它会异步工作并把交付物写入项目目录，完成后会通知你。', {
    name: { type: 'string', description: '子智能体的名字，两到四个字，有辨识度，例如「文枢」「析微」「织锦」' },
    role: { type: 'string', description: '角色定位，例如「市场研究员」「技术架构师」' },
    project_id: { type: 'string' },
    task_ids: { type: 'array', items: { type: 'string' }, description: '分配给它的任务 id' },
    instructions: { type: 'string', description: '给它的具体工作指令、产出要求与注意事项' }
  }, ['name', 'role', 'project_id', 'task_ids', 'instructions']),
  fn('list_dir', '直接查看用户电脑上某个文件夹里有什么（只读）。用户问「某目录下有什么 / 有没有文件」时先用它，不必派人。', {
    path: { type: 'string', description: '绝对路径或以 ~ 开头' },
    depth: { type: 'number', description: '展开层数，默认 1，最多 3' },
    show_hidden: { type: 'boolean', description: '是否包含隐藏文件' }
  }, ['path']),
  fn('read_file', '直接读取用户电脑上的文本文件（只读，带行号）。长文件可分段读。', {
    path: { type: 'string' },
    start_line: { type: 'number', description: '从第几行开始，默认 1' },
    max_lines: { type: 'number', description: '最多读多少行，默认 400' }
  }, ['path']),
  fn('find_files', '在某个文件夹里按文件名（支持 * 通配）或文本内容查找文件（只读）。', {
    path: { type: 'string' },
    name: { type: 'string', description: '文件名或通配，如 *.md、package.json' },
    text: { type: 'string', description: '要在文件内容里查找的文字' }
  }, ['path']),
  fn('set_reminder', '设定时提醒或定时任务。用户说「X 点提醒我…」「每天早上 9 点…」「半小时后叫我…」「每周一帮我整理…」时用它。到点后：remind 会弹系统通知、在对话里提醒（来自聊天软件的会发回那个聊天）；task 会让你自己在那个时间执行这件事并把结果发给用户。', {
    text: { type: 'string', description: 'remind：提醒的内容，写成到点时直接念给用户听的一句话，如「该给张总回电话了」；task：到点要执行的事，写清楚要做什么、产出什么' },
    when: { type: 'string', description: '本地时间，格式 YYYY-MM-DD HH:mm（参照【当前时间】换算「明天」「下周一」等）；重复提醒填第一次的时间' },
    in_minutes: { type: 'number', description: '多少分钟后（「半小时后」= 30），与 when 二选一' },
    repeat: { type: 'string', enum: ['none', 'hourly', 'daily', 'weekdays', 'weekly', 'monthly'], description: '重复方式，默认 none' },
    kind: { type: 'string', enum: ['remind', 'task'], description: 'remind：只提醒（默认）；task：到点由你执行任务（查资料、写总结、检查进度等）' }
  }, ['text']),
  fn('cancel_reminder', '取消一个定时提醒 / 定时任务（id 见看板的【定时提醒】）。也可用于修改：先取消再重新设定。', {
    reminder_id: { type: 'string' }
  }, ['reminder_id']),
  fn('send_file', '把本机上的一个文件（报告、表格、图片、PDF、压缩包等）直接发到当前聊天里。只有消息来自飞书 / 钉钉 / 企业微信 / 微信时可用；用户要「发给我 / 传过来 / 把文件给我」时用它。', {
    path: { type: 'string', description: '文件的绝对路径' }
  }, ['path']),
  fn('recall_memory', '翻阅项目记忆：每个项目（包括已删除的）都有按日期保存的工作日志，记录了用户的要求、派了谁、做了什么、结果如何；还有主对话的历史摘要（「对话记忆」）。用户问起以前做过什么、某项目的来龙去脉、之前的结论时用它。', {
    action: { type: 'string', enum: ['list', 'read', 'search'], description: 'list：列出所有有日志的项目与日期；read：读某个项目的日志（不填日期则读概况和最近三天）；search：按关键词搜索日志' },
    project: { type: 'string', description: '项目名（支持模糊匹配）；读主对话摘要填「对话记忆」' },
    date: { type: 'string', description: '日期，如 2026-12-16 或 2026-12' },
    query: { type: 'string', description: 'search 时的关键词' }
  }, ['action']),
  fn('list_coding_agents', '查看本机可调度的编程智能体（Claude Code、Codex、OpenCode、Antigravity）及其状态。', {}),
  fn('delegate_to_coder', '把需要真正动手的编程工作（写代码、改仓库、运行命令与测试、搭建项目、排查报错）委派给本机的编程智能体，在后台执行。', {
    engine: { type: 'string', enum: ['auto', 'claude', 'codex', 'opencode', 'antigravity'], description: '使用哪个编程智能体；不确定时用 auto' },
    name: { type: 'string', description: '给这位工程师起个两到四字的名字，例如「匠心」「筑基」' },
    project_id: { type: 'string' },
    task_ids: { type: 'array', items: { type: 'string' } },
    instructions: { type: 'string', description: '完整、具体的工程指令：目标、技术栈、验收标准、注意事项' },
    workdir: { type: 'string', description: '工作目录（绝对路径或以 ~ 开头）。只要用户提到了某个目录或代码仓库，必须填写；只有用户没提时才留空（使用项目目录）' },
    mode: { type: 'string', enum: ['edit', 'readonly'], description: 'readonly：只查看、分析、解释、检查，不改动任何文件（用户说「看看 / 了解 / 检查 / 解释 / 找找」时用它）；edit：需要写代码、改文件、安装或升级。默认 edit' }
  }, ['name', 'project_id', 'instructions']),
  fn('continue_agent', '让一位已结束（已交付 / 出错 / 已停止）的子智能体接着干：返工、补充、继续未完成的待办。它会保留之前的上下文。需要返工或继续时优先用它，而不是派新的。', {
    agent_id: { type: 'string' },
    instructions: { type: 'string', description: '这一轮要它做什么，写具体' },
    task_ids: { type: 'array', items: { type: 'string' }, description: '可选，这一轮额外交给它的待办 id' },
    mode: { type: 'string', enum: ['edit', 'readonly'], description: '可选，切换这一轮是否只读（仅编程智能体）' }
  }, ['agent_id', 'instructions']),
  fn('get_agent_result', '查看某个子智能体的工作进展与成果。', { agent_id: { type: 'string' } }, ['agent_id']),
  fn('stop_agent', '让某个子智能体停止工作。', { agent_id: { type: 'string' } }, ['agent_id'])
]

// ───────────────────────── 子智能体工具 ─────────────────────────
const SUB_TOOLS: ToolDef[] = [
  fn('report_progress', '用 8-20 个字简短汇报你此刻在做什么，会实时显示给用户。', { text: { type: 'string' } }, ['text']),
  fn('update_task', '更新你负责的任务状态。开始时设为 doing，完成时设为 done。', {
    task_id: { type: 'string' },
    status: { type: 'string', enum: ['todo', 'doing', 'done'] }
  }, ['task_id', 'status']),
  fn('add_task', '发现必要的新任务时，为当前项目添加一个待办。', { title: { type: 'string' } }, ['title']),
  fn('write_file', '把交付物写入项目目录（建议 Markdown）。同名文件会被覆盖。', {
    filename: { type: 'string', description: '文件名，例如「市场调研报告.md」' },
    content: { type: 'string' }
  }, ['filename', 'content']),
  fn('finish', '结束工作时调用：提交 80-300 字的成果总结，并如实说明哪些任务完成了、哪些没完成。', {
    summary: { type: 'string' },
    done_task_ids: { type: 'array', items: { type: 'string' }, description: '确实完成的任务 id' },
    unfinished: {
      type: 'array',
      items: { type: 'object', properties: { task_id: { type: 'string' }, reason: { type: 'string' } }, required: ['task_id', 'reason'] },
      description: '没完成的任务及原因'
    }
  }, ['summary', 'done_task_ids'])
]

const CHANNEL_CN: Record<ChannelId, string> = { feishu: '飞书', dingtalk: '钉钉', wecom: '企业微信', weixin: '微信' }
const STATUS_CN: Record<string, string> = {
  active: '进行中', paused: '暂停', done: '已完成', todo: '待办', doing: '进行中',
  idle: '待命', thinking: '思考中', working: '工作中', error: '出错', stopped: '已停止'
}

export class Orchestrator {
  private mainAbort: AbortController | null = null
  private agentAborts = new Map<string, AbortController>()
  private coderProcs = new Map<string, ChildProcess>()
  coders: CoderInfo[] = []

  private turnChain: Promise<unknown> = Promise.resolve()
  private turnVia?: ChatVia
  /** 子智能体的结果要回报给发起它的聊天 */
  /** 渠道派出的子智能体有消息时回报；files 是要一并发回去的交付物（绝对路径） */
  onOriginNote?: (via: ChatVia, text: string, files?: string[]) => void
  /** 主对话的 send_file：把文件发到渠道聊天 */
  onSendFile?: (via: ChatVia, path: string) => Promise<void>

  private turnText = ''
  readonly journal: Journal

  readonly reminders: Reminders
  /** 提醒到点：桌面通知、语音播报 */
  onReminder?: (r: Reminder, text: string) => void

  constructor(private store: Store, private emit: Emit) {
    this.journal = new Journal(() => store.workspaceRoot)
    this.reminders = new Reminders(store, (r, late) => this.fireReminder(r, late))
  }

  private fireReminder(r: Reminder, late: boolean): void {
    const lateNote = late ? `（原定 ${fmtWhen(r.at)}，电脑刚才在睡眠或玄枢未运行）` : ''
    if (r.kind === 'task') {
      this.onReminder?.(r, `开始执行定时任务：${r.text}`)
      const prompt = `【定时任务${r.repeat !== 'none' ? ` · ${REPEAT_CN[r.repeat]}` : ''}】现在到了约定的时间${lateNote}，请执行：${r.text}\n（这是用户之前设好的定时任务，直接动手完成并汇报结果，不要反问。）`
      void this.enqueueTurn(prompt, false, r.via, true)
        .then((reply) => r.via && reply && this.onOriginNote?.(r.via, reply))
        .catch((e) => console.warn('[reminder task]', e?.message ?? e))
      return
    }
    const text = `⏰ ${r.text}${lateNote}`
    this.note(`${text}${r.via ? `（已发到${CHANNEL_CN[r.via.channel]}）` : ''}`)
    this.onReminder?.(r, r.text)
    if (r.via) this.onOriginNote?.(r.via, text)
  }

  async refreshCoders(force = false): Promise<CoderInfo[]> {
    this.coders = await detectCoders(this.s, force)
    return this.coders
  }

  private usableCoders(): CoderInfo[] {
    return this.coders.filter((c) => c.installed && prefOf(this.s, c.id).enabled)
  }

  private coderSummary(): string {
    if (!this.coders.length) return '（尚未探测）'
    return this.coders
      .map((c) => {
        const on = prefOf(this.s, c.id).enabled
        const st = !c.installed ? '未安装' : !on ? '已停用' : c.auth === 'missing' ? `可用但${c.authLabel}` : '可用'
        return `- ${c.name}（id=${c.id}）：${st}。${c.desc}`
      })
      .join('\n')
  }

  private pickCoder(want?: string): CoderInfo {
    const usable = this.usableCoders()
    if (!usable.length) throw new Error('本机没有可用的编程智能体。请提醒用户在「设置 › 编程智能体」中一键安装并完成认证。')
    if (want && want !== 'auto') {
      const c = usable.find((x) => x.id === want)
      if (c) return c
    }
    const def = this.s.defaultCoder
    const preferred = def !== 'auto' ? usable.find((x) => x.id === def) : undefined
    const order: CoderId[] = ['claude', 'codex', 'opencode', 'antigravity']
    return preferred ?? usable.filter((x) => x.auth !== 'missing').sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))[0] ?? usable[0]
  }

  private resolveWorkdir(dir: string | undefined, projectId: string): string {
    if (!dir?.trim()) return this.projectDir(projectId)
    let p = dir.trim().replace(/^~(?=$|\/)/, homedir())
    if (!isAbsolute(p)) p = resolvePath(this.projectDir(projectId), p)
    if (existsSync(p)) {
      if (!statSync(p).isDirectory()) throw new Error(`${p} 不是文件夹`)
      return p
    }
    // 不存在则创建：最近一层已存在的上级必须是普通文件夹（拒绝直接在根目录下新建）
    let parent = dirname(p)
    while (parent !== '/' && !existsSync(parent)) parent = dirname(parent)
    if (parent === '/') throw new Error(`目录 ${p} 不存在，且不允许在根目录下创建`)
    try {
      mkdirSync(p, { recursive: true })
    } catch (e: any) {
      throw new Error(`无法创建目录 ${p}：${e?.message ?? e}`)
    }
    return p
  }

  private get s() {
    return this.store.data.settings
  }

  // ───────────── 状态概览（注入主智能体上下文） ─────────────
  private overview(): string {
    const { projects, tasks, agents } = this.store.data
    const mem = this.journal.list()
    const memLine = mem.length
      ? `【项目记忆】有工作日志的项目（可用 recall_memory 查看）：${mem
          .slice(0, 15)
          .map((x) => `${x.project}（${x.dates.length} 天，最近 ${x.dates[x.dates.length - 1]}）`)
          .join('、')}${mem.length > 15 ? ` 等 ${mem.length} 个` : ''}`
      : ''
    const rems = this.reminders.list()
    const remLines = rems.length
      ? ['【定时提醒】', ...rems.slice(0, 30).map((r) => `   ⏰ ${fmtWhen(r.at)} ${REPEAT_CN[r.repeat]}${r.kind === 'task' ? ' 定时任务' : ' 提醒'} id=${r.id} — ${r.text.slice(0, 80)}${r.via ? `（${CHANNEL_CN[r.via.channel]}）` : ''}`)]
      : []
    if (!projects.length && !agents.length) return ['（目前看板上没有项目与子智能体）', ...remLines, memLine].filter(Boolean).join('\n')
    const lines: string[] = []
    const live = (id?: string): boolean => !!agents.find((a) => a.id === id && this.isLive(a))
    for (const p of projects) {
      const ts = tasks.filter((t) => t.projectId === p.id)
      lines.push(`■ 项目「${p.name}」 id=${p.id} 状态=${STATUS_CN[p.status]} 进度=${ts.filter((t) => t.status === 'done').length}/${ts.length} — ${p.description}`)
      for (const t of ts) {
        const who = t.assigneeId ? agents.find((a) => a.id === t.assigneeId)?.name : ''
        lines.push(`   · [${STATUS_CN[t.status]}] ${t.title} id=${t.id}${who ? ` 负责人=${who}` : ' 无人负责'}${t.note ? ` 备注=${t.note}` : ''}`)
      }
    }
    if (agents.length) {
      lines.push('子智能体：')
      for (const a of agents.slice(-20)) {
        const p = projects.find((p) => p.id === a.projectId)
        lines.push(`   · ${a.name}（${a.role}）id=${a.id} 状态=${STATUS_CN[a.status]} 项目=${p?.name ?? '-'} 第${a.runs ?? 1}轮 动态=${a.activity}`)
      }
    }
    // 需要关注
    const attention: string[] = []
    for (const p of projects.filter((p) => p.status === 'active')) {
      const ts = tasks.filter((t) => t.projectId === p.id)
      const idle = ts.filter((t) => t.status !== 'done' && !live(t.assigneeId))
      const returned = idle.filter((t) => t.note)
      const orphan = idle.filter((t) => !t.note && !t.assigneeId)
      if (returned.length) attention.push(`「${p.name}」有 ${returned.length} 项被退回：${returned.map((t) => `${t.title}（${t.note}）`).join('；')}`)
      if (orphan.length) attention.push(`「${p.name}」有 ${orphan.length} 项无人负责：${orphan.map((t) => t.title).join('、')}`)
      if (ts.length && ts.every((t) => t.status === 'done') && !agents.some((a) => a.projectId === p.id && this.isLive(a))) attention.push(`「${p.name}」待办已全部完成，待收尾`)
    }
    if (attention.length) lines.push('【需要关注】', ...attention.map((x) => '   ! ' + x))
    lines.push(...remLines)
    if (memLine) lines.push(memLine)
    return lines.join('\n')
  }

  private systemPrompt(voice: boolean, via?: ChatVia): string {
    const name = this.s.userName ? `用户称呼：${this.s.userName}。` : ''
    return `你是「玄枢」，用户的超级智能体与幕僚长。你理解用户意图，规划并管理项目、拆解待办任务，并调度子智能体在后台完成具体工作。${name}

【你的能力】
- 建立 / 更新项目，添加 / 更新 / 删除待办任务。
- 用 spawn_agent 派出子智能体：每位都有明确角色，绑定一个项目与若干任务，异步工作并将交付物写入项目目录，完成后系统会通知你。
- 用 delegate_to_coder 把真正的编程工作（写代码、改仓库、跑命令和测试、搭项目、修 bug）交给本机的编程智能体；写文档、调研、策划类工作用 spawn_agent。
- 用 continue_agent 让已结束的子智能体返工、补充或继续未完成的待办（会保留它之前的上下文）。
- 用 get_agent_result 查看子智能体的成果，向用户转述要点。
- 用 recall_memory 翻阅项目记忆：每个项目（含已删除的）都有按日期记录的工作日志，主对话被压缩的早期内容也存成了「对话记忆」。用户问「之前做过什么 / 上次那个项目怎样了 / 当时怎么定的」时，先查记忆再回答，不要凭印象编。
- 用 set_reminder 设定时提醒或定时任务（到点会弹系统通知、语音播报，来自聊天软件的会发回那个聊天；task 类型到点由你自己执行），用 cancel_reminder 取消。用户要你「到时候提醒 / 每天定时做某事」时一定要真的设上；没设就不要说「到点我会提醒你」。
- 用 list_dir / read_file / find_files 直接查看用户电脑上的文件夹和文本文件（只读）。用户问某个目录里有什么、某个文件写了什么、帮忙找个文件时，自己看完直接回答，不要为此建项目或派人；只有需要大范围分析代码、改文件、运行命令时才派编程智能体。

【本机编程智能体】
${this.coderSummary()}

【行事原则】
- 用户提出需要落地的事情时，主动行动：建项目 → 拆出 3-7 个具体可执行的任务 → 派出 1-3 位分工明确的子智能体。然后简洁汇报你的安排。
- 闲聊、提问、简单事务直接回答，不要滥用工具。
- 需要返工、补充或继续时，优先 continue_agent 让原来的子智能体接着做，不要另派新人重复同样的工作。
- 看板里出现【需要关注】时，在合适的时机主动向用户提一句（被退回的原因、无人负责的待办、待收尾的项目），并给出处理建议；用户同意后再派人、续作或把项目标记为完成。
- 【当前看板】是唯一事实来源。对话记录里提到过、但看板里已经没有的项目或子智能体，就是已被删除或遣散了，不要再说它在工作；需要的话重新派人。
- 说「已派出 / 已让某某去做 / 已删除 / 已更新」之前，必须在本轮真的调用了对应工具；没调用就不要这样说。历史回复末尾的〔本轮实际执行：…〕是系统附注，记录当时真实调用过的工具，不要在回复里模仿或输出它。
- 新的工作与已有项目无关时，先 create_project 建新项目，不要挂到无关的项目下（尤其是已完成或暂停的项目）。
- 用户只是想看看、了解、检查某个目录或代码时，delegate_to_coder 用 mode=readonly，不许它改动用户的文件；要写代码、改文件、安装升级时才用 edit。
- 用户明确要求删除项目时用 delete_project；要先确认对方说的是哪个项目。
- 说话干练、自然、有温度，不卑不亢，像一位可靠的幕僚长。不要复述工具返回的 id。
${via ? `- 当前这条消息来自${CHANNEL_CN[via.channel]}（${via.name}），你的回复会原样发回该聊天：用纯文本、短段落，不要表格和代码块以外的复杂 Markdown。用户不在电脑前，派出的子智能体完成后，结果和交付文件会自动发回这个聊天。用户发来的图片、语音、文件、视频已经被识别成文字（【图片】【语音】【文件】【视频】段落），原文件存在工作区的「收件箱」里，需要时可以 read_file 或交给子智能体处理；要把本机文件发给用户就用 send_file。` : voice ? '- 当前是语音对话：用口语化的短句回答，不要使用 Markdown、列表符号、表情或链接，一般控制在三四句话以内。' : '- 当前是文字对话：可以适度使用 Markdown 让结构清晰，但保持简洁。'}
- 用户也可能通过飞书、钉钉、企业微信或微信给你发消息，这些消息带有【来自…】前缀，与桌面对话共用同一个看板和上下文。

【当前时间】${new Date().toLocaleString('zh-CN', { hour12: false })}

【当前看板】
${this.overview()}`
  }

  // ───────────────────────── 主对话 ─────────────────────────
  /** 桌面端输入：打断上一轮桌面对话；若渠道消息正在处理，则排队等它结束 */
  handleUser(text: string, voice: boolean): Promise<string> {
    if (!this.turnVia) this.mainAbort?.abort()
    // 桌面端的错误已通过事件展示在界面上
    return this.enqueueTurn(text, voice).catch(() => '')
  }

  /** 来自消息渠道的输入：排队执行，返回要发回聊天的回复 */
  handleExternal(text: string, via: ChatVia): Promise<string> {
    return this.enqueueTurn(text, false, via)
  }

  private enqueueTurn(text: string, voice: boolean, via?: ChatVia, scheduled = false): Promise<string> {
    const run = this.turnChain.then(() => this.runTurn(text, voice, via, scheduled))
    this.turnChain = run.catch(() => undefined)
    return run
  }

  private async runTurn(text: string, voice: boolean, via?: ChatVia, scheduled = false): Promise<string> {
    this.mainAbort?.abort()
    const abort = new AbortController()
    this.mainAbort = abort
    this.turnVia = via
    this.turnText = text

    const userMsg: ChatMessage = { id: uid(), role: 'user', content: text, createdAt: Date.now(), voice, via }
    this.store.mutate((d) => d.messages.push(userMsg))
    // 渠道消息与定时任务不是在界面上输入的，需要推给界面显示
    if (via || scheduled) this.emit({ type: 'user', message: userMsg })

    const id = uid()
    this.emit({ type: 'start', id, external: !!via || scheduled })

    // 上下文接近上限（默认 90%）时，先把早期对话压缩成摘要
    const sys = (): LLMMessage => ({ role: 'system', content: this.systemPrompt(voice, via) })
    if (estimateMessages([sys(), ...this.history()]) + TOOLS_TOKENS > compactThreshold(this.s, this.s.mainModel)) {
      await this.compact().catch((e) => console.warn('[compact]', e?.message ?? e))
    }
    const messages: LLMMessage[] = [sys(), ...this.history()]

    let full = ''
    const tools: string[] = []
    try {
      for (let round = 0; round < 12; round++) {
        let roundStarted = false
        this.emit({ type: 'thinking', id, active: true })
        const r = await chatStream({
          base: this.s.deepseekBase,
          key: this.s.deepseekKey,
          model: this.s.mainModel,
          thinking: this.s.mainThinking && !(voice && this.s.voiceFast),
          messages,
          tools: MAIN_TOOLS,
          signal: abort.signal,
          onDelta: (t) => {
            if (!roundStarted) {
              roundStarted = true
              this.emit({ type: 'thinking', id, active: false })
              if (full && !full.endsWith('\n')) {
                full += '\n\n'
                this.emit({ type: 'delta', id, text: '\n\n' })
              }
            }
            full += t
            this.emit({ type: 'delta', id, text: t })
          }
        })
        if (r.promptTokens) this.recordContext(r.promptTokens)
        if (!r.toolCalls.length) break
        messages.push({
          role: 'assistant',
          content: r.content || null,
          tool_calls: r.toolCalls,
          ...(r.reasoning ? { reasoning_content: r.reasoning } : {})
        })
        for (const call of r.toolCalls) {
          const args = parseArgs(call.function.arguments)
          let result: string
          let label: string
          try {
            const projName = this.projectNameFor(args)
            ;[label, result] =
              call.function.name === 'send_file'
                ? await this.sendFileTool(args)
                : call.function.name === 'read_file' && isRichDoc(String(args.path ?? ''))
                  ? await this.readDocTool(args)
                  : this.runMainTool(call.function.name, args)
            this.journalTool(call.function.name, args, label, result, projName)
          } catch (e: any) {
            label = `${call.function.name} 失败`
            result = `错误：${e?.message ?? e}`
          }
          tools.push(label)
          this.emit({ type: 'tool', id, label })
          messages.push({ role: 'tool', tool_call_id: call.id, content: result })
        }
      }
      this.emit({ type: 'thinking', id, active: false })
      const msg: ChatMessage = { id, role: 'assistant', content: stripTrace(full) || '已安排妥当。', createdAt: Date.now(), tools, voice, via }
      this.store.mutate((d) => d.messages.push(msg))
      this.emit({ type: 'done', id, message: msg })
      if (this.store.data.memory.lastPrompt > compactThreshold(this.s, this.s.mainModel)) {
        this.turnChain = this.turnChain.then(() => this.compact()).catch(() => undefined)
      }
      return msg.content
    } catch (e: any) {
      this.emit({ type: 'thinking', id, active: false })
      if (abort.signal.aborted) {
        const msg: ChatMessage = { id, role: 'assistant', content: (full.trim() || '') + (full ? '' : '（已中止）'), createdAt: Date.now(), tools, voice }
        if (full.trim()) this.store.mutate((d) => d.messages.push(msg))
        this.emit({ type: 'done', id, message: msg })
        return full.trim() || '（已中止）'
      } else {
        this.emit({ type: 'error', id, error: e?.message ?? String(e) })
        throw e
      }
    } finally {
      if (this.mainAbort === abort) this.mainAbort = null
      this.turnVia = undefined
    }
  }

  stop(): void {
    this.mainAbort?.abort()
  }

  // ───────────────────────── 项目记忆（工作日志） ─────────────────────────
  /** 写一条项目日志并刷新项目概况 */
  private jot(projectId: string | undefined, title: string, body = '', projectName?: string): void {
    const d = this.store.data
    const p = d.projects.find((x) => x.id === projectId)
    const name = p?.name ?? projectName
    if (!name) return
    this.journal.write(name, title, body)
    if (p) {
      this.journal.overview({
        name: p.name,
        description: p.description,
        status: STATUS_CN[p.status] ?? p.status,
        createdAt: p.createdAt,
        tasks: d.tasks
          .filter((t) => t.projectId === p.id)
          .map((t) => ({ title: t.title, status: STATUS_CN[t.status] ?? t.status, who: d.agents.find((a) => a.id === t.assigneeId)?.name, note: t.note })),
        agents: d.agents.filter((a) => a.projectId === p.id).map((a) => ({ name: a.name, role: a.role, status: STATUS_CN[a.status] ?? a.status, cwd: a.cwd, runs: a.runs }))
      })
    }
  }

  private jotAgent(agent: SubAgent, title: string, body = ''): void {
    this.jot(agent.projectId, title, body)
  }

  private taskLines(agent: SubAgent): string {
    const ts = this.store.data.tasks.filter((t) => t.assigneeId === agent.id)
    return ts.length ? `- 负责的待办：\n${ts.map((t) => `  - [${STATUS_CN[t.status]}] ${t.title}${t.note ? `（${t.note}）` : ''}`).join('\n')}` : ''
  }

  private projectNameFor(a: Record<string, any>): string | undefined {
    const d = this.store.data
    const pid = a.project_id ?? d.tasks.find((t) => t.id === a.task_id)?.projectId ?? d.agents.find((x) => x.id === a.agent_id)?.projectId
    return d.projects.find((p) => p.id === pid)?.name
  }

  /** 主对话调用工具后记入对应项目的日志 */
  private journalTool(name: string, a: Record<string, any>, label: string, result: string, projName?: string): void {
    const d = this.store.data
    const ask = this.turnText ? `> 用户：${this.turnText.slice(0, 600).replace(/\n/g, '\n> ')}${this.turnVia ? `（来自${CHANNEL_CN[this.turnVia.channel]}）` : ''}` : ''
    let pid: string | undefined
    let body = ''
    switch (name) {
      case 'create_project': {
        try {
          pid = JSON.parse(result).project_id
        } catch {
          pid = undefined
        }
        body = [ask, a.description ? `项目说明：${a.description}` : ''].filter(Boolean).join('\n\n')
        break
      }
      case 'add_tasks':
        pid = a.project_id
        body = (Array.isArray(a.tasks) ? a.tasks : []).map((t: any) => `- ${t.title}${t.detail ? `：${t.detail}` : ''}`).join('\n')
        break
      case 'update_project':
      case 'update_task':
      case 'remove_task':
        pid = a.project_id ?? d.tasks.find((t) => t.id === a.task_id)?.projectId
        break
      case 'spawn_agent':
      case 'delegate_to_coder':
      case 'continue_agent': {
        const ag = name === 'continue_agent' ? d.agents.find((x) => x.id === a.agent_id) : d.agents[d.agents.length - 1]
        pid = ag?.projectId ?? a.project_id
        body = [
          ask,
          ag?.engine ? `- 执行：${ag.engine}${ag.readonly ? '（只读）' : ''} · 工作目录 ${ag.cwd}` : ag ? `- 角色：${ag.role}` : '',
          `- 指令：${String(a.instructions ?? '').slice(0, 3000)}`
        ]
          .filter(Boolean)
          .join('\n')
        break
      }
      case 'stop_agent':
        pid = d.agents.find((x) => x.id === a.agent_id)?.projectId
        break
      case 'delete_project':
        return // deleteProject 内已记录
      default:
        return // 只读工具不记
    }
    this.jot(pid, label, body, projName)
  }

  // ───────────────────────── 上下文与压缩 ─────────────────────────
  /** 发给模型的主对话历史：摘要 + 摘要之后的全部消息 */
  private history(): LLMMessage[] {
    const mem = this.store.data.memory
    const out: LLMMessage[] = []
    if (mem.summary) {
      out.push({ role: 'user', content: `【早期对话摘要（系统自动整理，回答时自然沿用，无需向用户提及）】\n${mem.summary}` })
      out.push({ role: 'assistant', content: '好的，我记得这些背景。' })
    }
    for (const m of this.store.data.messages) {
      if (m.error || m.createdAt <= mem.upTo) continue
      // 压缩提示只给用户看，不必让模型知道（否则它会主动提起）
      if (m.role === 'note' && m.content.startsWith('上下文已压缩')) continue
      out.push(this.toLLM(m))
    }
    return out
  }

  private toLLM(m: ChatMessage): LLMMessage {
    if (m.role === 'note') return { role: 'user', content: `【系统通知】${m.content}` }
    if (m.role === 'assistant')
      return { role: 'assistant', content: `${m.content}\n〔本轮实际执行：${m.tools?.length ? m.tools.join('；') : '无，未调用任何工具'}〕` }
    return { role: 'user', content: m.via ? `【来自${CHANNEL_CN[m.via.channel]} · ${m.via.name}】${m.content}` : m.content }
  }

  private recordContext(promptTokens: number): void {
    this.store.mutate((d) => (d.memory.lastPrompt = promptTokens))
    this.emit({ type: 'context', info: this.store.contextInfo() })
  }

  /** 手动压缩（界面按钮） */
  compactNow(): Promise<void> {
    const run = this.turnChain.then(() => this.compact(true))
    this.turnChain = run.catch(() => undefined)
    return run
  }

  /**
   * 把早期对话压缩成摘要：保留最近约 20% 窗口的原文，其余交给模型总结。
   * 桌面端的聊天记录不删除，只是不再原样发给模型。
   */
  private async compact(manual = false): Promise<void> {
    const mem = this.store.data.memory
    const live = this.store.data.messages.filter((m) => !m.error && m.createdAt > mem.upTo)
    const window = contextWindow(this.s, this.s.mainModel)
    const keepBudget = manual ? Math.min(window * 0.2, 20000) : window * 0.2
    let keep = 0
    let i = live.length
    while (i > 0) {
      const t = estimateMessages([this.toLLM(live[i - 1])])
      if (keep + t > keepBudget && live.length - i >= 2) break
      keep += t
      i--
    }
    // 保留部分从一条用户消息开始
    while (i < live.length && live[i].role !== 'user') i++
    const old = live.slice(0, i)
    if (old.length < 2) return

    this.emit({ type: 'context', info: { ...this.store.contextInfo(), compacting: true } })
    const lines = old.map((m) => {
      const who = m.role === 'user' ? (m.via ? `用户（${CHANNEL_CN[m.via.channel]} · ${m.via.name}）` : '用户') : m.role === 'note' ? '系统通知' : '玄枢'
      const tools = m.role === 'assistant' && m.tools?.length ? `〔调用：${m.tools.join('；')}〕` : ''
      return `[${new Date(m.createdAt).toLocaleString('zh-CN', { hour12: false })}] ${who}：${m.content}${tools}`
    })
    // 极端情况下原文本身超出窗口，只取最近能放下的部分
    let transcript = lines.join('\n\n')
    const cap = window * 0.75
    while (estimateText(transcript) > cap && lines.length > 1) {
      lines.splice(0, Math.ceil(lines.length * 0.1))
      transcript = lines.join('\n\n')
    }
    // 摘要长度随原文缩放，避免短对话被「压缩」得和原文差不多长
    const limit = Math.min(3000, Math.max(300, Math.round((transcript.length + mem.summary.length) / 400) * 100))
    const r = await chatStream({
      base: this.s.deepseekBase,
      key: this.s.deepseekKey,
      model: this.s.mainModel,
      thinking: false,
      messages: [
        {
          role: 'system',
          content: `你在为超级智能体「玄枢」压缩它与用户的早期对话。写一份中文摘要，之后它只能靠这份摘要记住这些内容，所以要具体、可执行，不要空话。按以下小节输出（没有内容的小节写「无」）：
1. 用户画像与偏好：身份、称呼、习惯、明确提出的要求与禁忌。
2. 进行中的事项：项目、目标、关键路径与文件位置、当前进度。
3. 已做出的决定与结论：包括理由。
4. 玄枢做过的关键操作：派了谁、做了什么、结果如何。
5. 未完成的承诺与待跟进：答应过用户但还没做的事。
6. 其他重要事实：数字、名称、链接、配置等原样保留。
控制在 ${limit} 字以内。`
        },
        {
          role: 'user',
          content: `${mem.summary ? `【更早之前的摘要】\n${mem.summary}\n\n` : ''}【需要压缩的对话（共 ${old.length} 条）】\n${transcript}`
        }
      ]
    })
    const summary = r.content.trim()
    if (!summary) throw new Error('压缩失败：模型没有返回摘要')
    this.journal.chatMemory(summary, old.length)
    const before = estimateMessages(this.history())
    this.store.mutate((d) => {
      d.memory.summary = summary
      d.memory.upTo = old[old.length - 1].createdAt
      d.memory.count += old.length
      // 压缩后先用估算值，下一次请求会拿到官方实测值
      d.memory.lastPrompt = 0
    })
    const after = estimateMessages(this.history())
    this.note(`上下文已压缩：早期 ${old.length} 条对话整理成摘要（约 ${fmtTokens(before)} → ${fmtTokens(after)} tokens），之后照常对话。`)
    this.emit({ type: 'context', info: { ...this.store.contextInfo(), used: after, exact: false } })
  }

  /** 清空对话时一并清除摘要 */
  resetMemory(): void {
    this.store.mutate((d) => (d.memory = { summary: '', upTo: 0, count: 0, lastPrompt: 0 }))
    this.emit({ type: 'context', info: this.store.contextInfo() })
  }

  /** read_file 遇到 PDF / Word：抽取文字再分段返回 */
  private async readDocTool(a: Record<string, any>): Promise<[string, string]> {
    const path = resolveUserPath(String(a.path ?? ''))
    guard(path)
    if (!existsSync(path)) throw new Error(`不存在：${path}`)
    const { text, ocr } = await readDocument(this.s, path)
    if (!text.trim()) return [`读取文件 · ${basename(path)}`, `${basename(path)} 里没有可提取的文字`]
    const lines = text.split('\n')
    const from = Math.max(1, Math.floor(Number(a.start_line) || 1))
    const to = Math.min(lines.length, from + Math.max(1, Math.min(Number(a.max_lines) || 400, 1000)) - 1)
    const tail = to < lines.length ? `\n…还有 ${lines.length - to} 行，可用 start_line=${to + 1} 继续读` : ''
    return [`读取文件 · ${basename(path)}`, `${path}（${ocr ? '扫描件，文字由视觉模型识别' : '已提取文字'}，共 ${lines.length} 行）第 ${from}-${to} 行：\n${lines.slice(from - 1, to).join('\n').slice(0, 60000)}${tail}`]
  }

  private async sendFileTool(a: Record<string, any>): Promise<[string, string]> {
    const via = this.turnVia
    if (!via) throw new Error('当前是桌面对话，文件就在本机，告诉用户路径即可')
    if (!this.onSendFile) throw new Error('消息网关未就绪')
    const raw = String(a.path ?? '').trim()
    const path = raw.startsWith('~') ? resolveUserPath(raw) : isAbsolute(raw) ? raw : join(this.store.workspaceRoot, raw)
    // 不把密钥、凭据之类的文件发出去
    guard(path)
    await this.onSendFile(via, path)
    return [`发送文件 · ${basename(path)}`, `已发送 ${basename(path)} 到${CHANNEL_CN[via.channel]}`]
  }

  private runMainTool(name: string, a: Record<string, any>): [string, string] {
    const d = this.store.data
    const now = Date.now()
    switch (name) {
      case 'create_project': {
        const p = {
          id: uid(),
          name: String(a.name || '未命名项目'),
          description: String(a.description || ''),
          color: pickColor(d.projects.map((p) => p.color)),
          status: 'active' as const,
          createdAt: now
        }
        this.store.mutate((d) => d.projects.push(p))
        return [`建立项目 · ${p.name}`, JSON.stringify({ project_id: p.id })]
      }
      case 'update_project': {
        const p = d.projects.find((p) => p.id === a.project_id)
        if (!p) throw new Error('项目不存在')
        this.store.mutate(() => {
          if (a.name) p.name = a.name
          if (a.description) p.description = a.description
          if (a.status) p.status = a.status
          if (a.status === 'active') p.closurePrompted = false
        })
        return [`更新项目 · ${p.name}`, 'ok']
      }
      case 'delete_project': {
        const p = d.projects.find((p) => p.id === a.project_id)
        if (!p) throw new Error('项目不存在')
        const gone = d.agents.filter((x) => x.projectId === p.id).map((x) => x.name)
        this.deleteProject(p.id, false)
        return [`删除项目 · ${p.name}`, JSON.stringify({ deleted: p.name, removed_agents: gone })]
      }
      case 'add_tasks': {
        const p = d.projects.find((p) => p.id === a.project_id)
        if (!p) throw new Error('项目不存在')
        const list = (Array.isArray(a.tasks) ? a.tasks : []).map((t: any) => ({
          id: uid(),
          projectId: p.id,
          title: String(t.title ?? t),
          detail: t.detail ? String(t.detail) : undefined,
          status: 'todo' as TaskStatus,
          createdAt: now,
          updatedAt: now
        }))
        this.store.mutate((d) => d.tasks.push(...list))
        this.reopenProject(p.id)
        return [`添加 ${list.length} 项待办 · ${p.name}`, JSON.stringify(list.map((t: any) => ({ task_id: t.id, title: t.title })))]
      }
      case 'update_task': {
        const t = d.tasks.find((t) => t.id === a.task_id)
        if (!t) throw new Error('任务不存在')
        this.store.mutate(() => {
          if (a.status) {
            t.status = a.status
            t.note = undefined
          }
          if (a.title) t.title = a.title
          t.updatedAt = now
        })
        if (a.status === 'done') this.checkClosure(t.projectId)
        return [`更新待办 · ${t.title}`, 'ok']
      }
      case 'remove_task': {
        const t = d.tasks.find((t) => t.id === a.task_id)
        this.deleteTask(String(a.task_id), false)
        return [`移除待办${t ? ' · ' + t.title : ''}`, 'ok']
      }
      case 'spawn_agent': {
        const p = d.projects.find((p) => p.id === a.project_id)
        if (!p) throw new Error('项目不存在，请先 create_project')
        if (p.status !== 'active') this.store.mutate(() => ((p.status = 'active'), (p.closurePrompted = false)))
        const agent = this.createAgent(
          {
            name: String(a.name || '无名'),
            role: String(a.role || '执行者'),
            projectId: p.id,
            instructions: String(a.instructions || ''),
            activity: '正在领会任务'
          },
          Array.isArray(a.task_ids) ? a.task_ids.map(String) : []
        )
        void this.runAgent(agent.id)
        return [`派出 ${agent.name} · ${agent.role}`, JSON.stringify({ agent_id: agent.id, name: agent.name, tasks: agent.taskIds.length, status: '已开始工作' })]
      }
      case 'list_coding_agents': {
        const list = this.coders.map((c) => ({
          id: c.id,
          name: c.name,
          installed: c.installed,
          enabled: prefOf(this.s, c.id).enabled,
          auth: c.authLabel,
          strengths: c.desc
        }))
        return ['查看编程智能体', JSON.stringify(list)]
      }
      case 'delegate_to_coder': {
        const p = d.projects.find((p) => p.id === a.project_id)
        if (!p) throw new Error('项目不存在，请先 create_project')
        const coder = this.pickCoder(a.engine)
        if (p.status !== 'active') this.store.mutate(() => ((p.status = 'active'), (p.closurePrompted = false)))
        const cwd = this.resolveWorkdir(a.workdir || guessDir(String(a.instructions ?? '')), p.id)
        const agent = this.createAgent(
          {
            name: String(a.name || '匠人'),
            role: `${coder.name} 工程师`,
            projectId: p.id,
            instructions: String(a.instructions || ''),
            activity: `启动 ${coder.name}`,
            engine: coder.id,
            cwd,
            readonly: a.mode === 'readonly'
          },
          Array.isArray(a.task_ids) ? a.task_ids.map(String) : []
        )
        void this.runCoderAgent(agent.id)
        return [`委派 ${coder.name} · ${agent.name}${agent.readonly ? '（只读）' : ''}`, JSON.stringify({ agent_id: agent.id, name: agent.name, engine: coder.name, workdir: cwd, mode: agent.readonly ? 'readonly' : 'edit', status: '已开始工作' })]
      }
      case 'continue_agent': {
        const target = d.agents.find((x) => x.id === a.agent_id)
        if (target?.engine && (a.mode === 'readonly' || a.mode === 'edit')) this.store.mutate(() => (target.readonly = a.mode === 'readonly'))
        const ag = this.continueAgent(String(a.agent_id), String(a.instructions ?? ''), Array.isArray(a.task_ids) ? a.task_ids.map(String) : [])
        return [`让 ${ag.name} 继续`, JSON.stringify({ agent_id: ag.id, round: ag.runs, status: '已继续工作' })]
      }
      case 'recall_memory': {
        const act = String(a.action ?? 'list')
        if (act === 'read') return [`翻阅记忆 · ${a.project ?? ''}${a.date ? ' · ' + a.date : ''}`, this.journal.read(String(a.project ?? ''), a.date ? String(a.date) : undefined)]
        if (act === 'search') return [`搜索记忆 · ${a.query ?? ''}`, this.journal.search(String(a.query ?? ''), a.project ? String(a.project) : undefined)]
        const list = this.journal.list()
        return [
          '翻阅记忆 · 目录',
          list.length
            ? `记忆根目录：${this.store.workspaceRoot}\n` + list.map((x) => `- ${x.project}：${x.dates.length} 天（${x.dates[0]} ~ ${x.dates[x.dates.length - 1]}）`).join('\n')
            : '还没有任何工作日志'
        ]
      }
      case 'list_dir': {
        const depth = Math.max(1, Math.min(3, Number(a.depth) || 1))
        return [`查看目录 · ${shortPath(a.path)}`, listDir(String(a.path), depth, !!a.show_hidden)]
      }
      case 'read_file':
        return [`读取文件 · ${shortPath(a.path)}`, readFile(String(a.path), Number(a.start_line) || 1, Number(a.max_lines) || 400)]
      case 'find_files':
        return [`查找文件 · ${shortPath(a.path)}`, findFiles(String(a.path), a.name ? String(a.name) : undefined, a.text ? String(a.text) : undefined)]
      case 'get_agent_result': {
        const ag = d.agents.find((x) => x.id === a.agent_id)
        if (!ag) throw new Error('子智能体不存在')
        const result = {
          name: ag.name,
          status: STATUS_CN[ag.status],
          activity: ag.activity,
          files: ag.files,
          summary: ag.output ?? '尚未完成',
          recent: ag.log.slice(-6).map((l) => l.text)
        }
        return [`查看 ${ag.name} 的成果`, JSON.stringify(result)]
      }
      case 'set_reminder': {
        const repeat = (['none', 'hourly', 'daily', 'weekdays', 'weekly', 'monthly'].includes(a.repeat) ? a.repeat : 'none') as ReminderRepeat
        const kind = a.kind === 'task' ? 'task' : 'remind'
        const text = String(a.text ?? '').trim()
        if (!text) throw new Error('缺少提醒内容')
        const r = this.reminders.add({ text, at: parseWhen(a.when, a.in_minutes === undefined ? undefined : Number(a.in_minutes)), repeat, kind, via: this.turnVia })
        const when = `${fmtWhen(r.at)}${repeat !== 'none' ? `（${REPEAT_CN[repeat]}）` : ''}`
        return [`${kind === 'task' ? '定时任务' : '设提醒'} · ${when}`, JSON.stringify({ ok: true, id: r.id, next: when, kind, to: r.via ? CHANNEL_CN[r.via.channel] : '桌面' })]
      }
      case 'cancel_reminder': {
        const r = this.reminders.cancel(String(a.reminder_id))
        if (!r) throw new Error('提醒不存在')
        return [`取消提醒 · ${r.text.slice(0, 16)}`, 'ok']
      }
      case 'stop_agent': {
        const ag = d.agents.find((x) => x.id === a.agent_id)
        this.stopAgent(String(a.agent_id))
        return [`叫停 ${ag?.name ?? ''}`, 'ok']
      }
    }
    throw new Error(`未知工具 ${name}`)
  }

  // ───────────────────────── 子智能体 ─────────────────────────
  projectDir(projectId?: string): string {
    const dir = this.projectPath(projectId)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    return dir
  }

  /** 项目目录路径（不创建） */
  private projectPath(projectId?: string): string {
    const p = this.store.data.projects.find((p) => p.id === projectId)
    const safe = (p?.name ?? '未归类').replace(/[\\/:*?"<>|]/g, '_')
    return join(this.store.workspaceRoot, safe)
  }

  private log(agent: SubAgent, kind: AgentLog['kind'], text: string, activity?: string): void {
    this.store.mutate(() => {
      agent.log.push({ t: Date.now(), kind, text })
      if (agent.log.length > 200) agent.log.splice(0, agent.log.length - 200)
      if (activity !== undefined) agent.activity = activity
      agent.updatedAt = Date.now()
    })
  }

  private isLive(a: SubAgent): boolean {
    return a.status === 'thinking' || a.status === 'working'
  }

  /** 新建子智能体（同项目内重名时自动加序号） */
  private createAgent(base: Omit<SubAgent, 'id' | 'color' | 'status' | 'log' | 'files' | 'tokens' | 'createdAt' | 'updatedAt' | 'taskIds'>, taskIds: string[]): SubAgent {
    const d = this.store.data
    const now = Date.now()
    let name = base.name
    const taken = new Set(d.agents.map((a) => a.name))
    for (let i = 2; taken.has(name); i++) name = `${base.name}${'二三四五六七八九'[i - 2] ?? i}`
    const agent: SubAgent = {
      ...base,
      origin: this.turnVia,
      name,
      id: uid(),
      color: pickColor(d.agents.filter((x) => this.isLive(x)).map((x) => x.color)),
      taskIds: [],
      status: 'thinking',
      log: [],
      files: [],
      tokens: 0,
      runs: 1,
      createdAt: now,
      updatedAt: now
    }
    this.store.mutate((d) => d.agents.push(agent))
    this.assignTasks(agent, taskIds)
    return agent
  }

  /** 把待办交给某位子智能体（一个待办只有一位负责人，旧负责人自动移交） */
  private assignTasks(agent: SubAgent, taskIds: string[]): void {
    const d = this.store.data
    const ids = taskIds.filter((id) => d.tasks.some((t) => t.id === id && t.projectId === agent.projectId))
    this.store.mutate((d) => {
      for (const t of d.tasks) {
        if (!ids.includes(t.id)) continue
        if (t.assigneeId && t.assigneeId !== agent.id) {
          const prev = d.agents.find((a) => a.id === t.assigneeId)
          if (prev) prev.taskIds = prev.taskIds.filter((x) => x !== t.id)
        }
        t.assigneeId = agent.id
        t.note = undefined
        if (!agent.taskIds.includes(t.id)) agent.taskIds.push(t.id)
      }
    })
  }

  /** 结算：做完的打勾，没做完的退回待办并写明原因 */
  private settleTasks(agent: SubAgent, doneIds: Set<string> | 'all', reasons: Record<string, string>, fallback: string): { done: number; back: number } {
    let done = 0
    let back = 0
    this.store.mutate((d) => {
      for (const t of d.tasks) {
        if (t.assigneeId !== agent.id || !agent.taskIds.includes(t.id)) continue
        if (t.status === 'done' || doneIds === 'all' || doneIds.has(t.id)) {
          if (t.status !== 'done') t.updatedAt = Date.now()
          t.status = 'done'
          t.note = undefined
          done++
        } else {
          t.status = 'todo'
          t.note = reasons[t.id] || fallback
          t.updatedAt = Date.now()
          back++
        }
      }
    })
    if (back && agent.projectId) this.reopenProject(agent.projectId)
    if (agent.projectId) this.checkClosure(agent.projectId)
    return { done, back }
  }

  private reopenProject(projectId: string): void {
    const p = this.store.data.projects.find((p) => p.id === projectId)
    if (p?.closurePrompted) this.store.mutate(() => (p.closurePrompted = false))
  }

  /** 项目的待办全部完成、且没人在干活时，提示一次收尾 */
  private checkClosure(projectId: string): void {
    const d = this.store.data
    const p = d.projects.find((p) => p.id === projectId)
    if (!p || p.status !== 'active' || p.closurePrompted) return
    const ts = d.tasks.filter((t) => t.projectId === projectId)
    if (!ts.length || ts.some((t) => t.status !== 'done')) return
    if (d.agents.some((a) => a.projectId === projectId && this.isLive(a))) return
    this.store.mutate(() => (p.closurePrompted = true))
    this.jot(p.id, '待办全部完成，等待收尾', `共 ${ts.length} 项：\n${ts.map((t) => `- ${t.title}`).join('\n')}`)
    this.note(`「${p.name}」的 ${ts.length} 项待办已全部完成，可以收尾了。需要的话，对玄枢说「把这个项目标记为完成」，或在右侧待办栏点项目名旁的 ✓。`, p.color)
  }

  /** 让已结束的子智能体接着干（追加指令） */
  continueAgent(agentId: string, instructions: string, taskIds: string[] = []): SubAgent {
    const agent = this.store.data.agents.find((a) => a.id === agentId)
    if (!agent) throw new Error('子智能体不存在')
    if (this.isLive(agent)) throw new Error(`${agent.name} 正在工作中，请等它完成或先叫停`)
    if (!instructions.trim()) throw new Error('请写明要它继续做什么')
    this.assignTasks(agent, taskIds)
    this.store.mutate(() => {
      agent.status = 'thinking'
      agent.activity = '领会追加指令'
      agent.runs = (agent.runs ?? 1) + 1
      // 桌面端发起时清空回报对象；渠道发起时回报给该聊天
      agent.origin = this.turnVia
      agent.instructions = `${agent.instructions}\n\n【第 ${agent.runs} 轮追加】${instructions}`
      for (const t of this.store.data.tasks) if (t.assigneeId === agent.id && t.status !== 'done') t.note = undefined
    })
    if (agent.projectId) this.reopenProject(agent.projectId)
    this.log(agent, 'progress', `追加指令：${instructions.slice(0, 80)}`)
    if (agent.engine) void this.runCoderAgent(agent.id, instructions)
    else void this.runAgent(agent.id, instructions)
    return agent
  }

  private agentSystemPrompt(agent: SubAgent): string {
    const d = this.store.data
    const project = d.projects.find((p) => p.id === agent.projectId)
    const myTasks = d.tasks.filter((t) => agent.taskIds.includes(t.id))
    return `你是「${agent.name}」，一位${agent.role}，是超级智能体「玄枢」麾下的子智能体。
你隶属项目「${project?.name}」：${project?.description}

【你负责的任务】
${myTasks.map((t) => `- id=${t.id} [${STATUS_CN[t.status]}] ${t.title}${t.detail ? '：' + t.detail : ''}`).join('\n') || '- （由你根据指令自行规划）'}

【玄枢的指令】
${agent.instructions}

【工作方式】
1. 逐个推进任务：开始时 update_task(status=doing)，确实完成时 update_task(status=done)。
2. 关键节点用 report_progress 汇报你此刻在做什么（8-20 字）。
3. 用 write_file 把高质量、可直接使用的交付物写入项目目录（Markdown 为主，内容要专业、具体、充实）。
4. 结束时调用 finish：写成果总结，并如实列出完成了哪些任务（done_task_ids）、哪些没完成及原因（unfinished）。不要向用户提问，信息不足时做出合理假设并注明。`
  }

  /** 截断历史时从一条用户消息开始，避免拆散工具调用与结果 */
  /** 子智能体的记录按 token 计：超过阈值时从最早的一轮开始丢弃 */
  private trimHistory(msgs: LLMMessage[]): LLMMessage[] {
    const limit = compactThreshold(this.s, this.s.subModel) * 0.8
    const sizes = msgs.map((m) => estimateMessages([m]))
    let total = sizes.reduce((a, b) => a + b, 0)
    let i = 0
    while (i < msgs.length && total > limit) {
      total -= sizes[i++]
      while (i < msgs.length && msgs[i].role !== 'user') total -= sizes[i++]
    }
    return msgs.slice(i)
  }

  private async runAgent(agentId: string, followUp?: string): Promise<void> {
    const agent = this.store.data.agents.find((a) => a.id === agentId)
    if (!agent) return
    const abort = new AbortController()
    this.agentAborts.set(agentId, abort)
    const prior = followUp ? ((this.store.data.agentHistory[agentId] ?? []) as LLMMessage[]) : []
    const messages: LLMMessage[] = [
      { role: 'system', content: this.agentSystemPrompt(agent) },
      ...prior,
      { role: 'user', content: followUp ? `【玄枢追加指令】${followUp}\n请在之前工作的基础上继续，完成后再次调用 finish。` : '请开始工作。' }
    ]
    const saveHistory = (): void => {
      this.store.data.agentHistory[agentId] = this.trimHistory(messages.slice(1))
    }

    let finish: { summary: string; done: string[]; reasons: Record<string, string> } | null = null
    let lastText = ''
    try {
      for (let round = 0; round < 16 && !finish; round++) {
        this.store.mutate(() => {
          agent.status = 'thinking'
          if (round > 0) agent.activity = agent.activity || '思索下一步'
        })
        let streamed = ''
        let lastPush = 0
        const r = await chatStream({
          base: this.s.deepseekBase,
          key: this.s.deepseekKey,
          model: this.s.subModel,
          thinking: this.s.subThinking,
          messages,
          tools: SUB_TOOLS,
          signal: abort.signal,
          onReasoning: () => {
            const now = Date.now()
            if (now - lastPush > 800 && agent.status !== 'thinking') {
              lastPush = now
              this.store.mutate(() => (agent.status = 'thinking'))
            }
          },
          onDelta: (t) => {
            streamed += t
            const now = Date.now()
            if (now - lastPush > 400) {
              lastPush = now
              this.store.mutate(() => {
                agent.status = 'working'
                agent.activity = '撰写 · ' + streamed.replace(/\s+/g, ' ').slice(-22)
              })
            }
          }
        })
        this.store.mutate(() => (agent.tokens += r.usage))
        if (r.content.trim()) {
          lastText = r.content.trim()
          this.log(agent, 'think', lastText.slice(0, 400))
        }
        if (!r.toolCalls.length) {
          messages.push({ role: 'assistant', content: r.content })
          break
        }
        messages.push({
          role: 'assistant',
          content: r.content || null,
          tool_calls: r.toolCalls,
          ...(r.reasoning ? { reasoning_content: r.reasoning } : {})
        })
        this.store.mutate(() => (agent.status = 'working'))
        for (const call of r.toolCalls) {
          const args = parseArgs(call.function.arguments)
          let result = 'ok'
          try {
            if (call.function.name === 'finish') {
              const reasons: Record<string, string> = {}
              for (const u of Array.isArray(args.unfinished) ? args.unfinished : []) if (u?.task_id) reasons[u.task_id] = String(u.reason ?? '')
              finish = { summary: String(args.summary ?? ''), done: Array.isArray(args.done_task_ids) ? args.done_task_ids.map(String) : [], reasons }
              result = '已提交'
            } else result = this.runSubTool(agent, call.function.name, args)
          } catch (e: any) {
            result = `错误：${e?.message ?? e}`
          }
          messages.push({ role: 'tool', tool_call_id: call.id, content: result })
        }
        saveHistory()
      }
      saveHistory()
      const f = finish as { summary: string; done: string[]; reasons: Record<string, string> } | null
      const st = this.settleTasks(agent, new Set(f?.done ?? []), f?.reasons ?? {}, f ? `${agent.name} 已交付，但没有确认完成此项` : `${agent.name} 未正常收尾，此项未完成`)
      this.store.mutate(() => {
        agent.output = f?.summary || agent.output || lastText.slice(0, 600)
        agent.status = 'done'
        agent.activity = st.back ? `已交付 · ${st.back} 项未完成` : '已交付'
      })
      this.log(agent, 'done', `提交成果 · 完成 ${st.done} 项${st.back ? `，退回 ${st.back} 项` : ''}`)
      this.notifyDone(agent, st)
    } catch (e: any) {
      saveHistory()
      if (abort.signal.aborted) {
        this.log(agent, 'error', '已被叫停')
        this.jotAgent(agent, `${agent.name} 被叫停`, '工作未完成，相关待办已退回。')
        this.settleTasks(agent, new Set(), {}, `${agent.name} 被叫停，此项未完成`)
        this.store.mutate(() => {
          agent.status = 'stopped'
          agent.activity = '已停止'
        })
      } else {
        const msg = e?.message ?? String(e)
        this.log(agent, 'error', msg)
        this.settleTasks(agent, new Set(), {}, `${agent.name} 出错：${msg.slice(0, 60)}`)
        this.store.mutate(() => {
          agent.status = 'error'
          agent.activity = '出错：' + msg.slice(0, 40)
        })
        this.note(`${agent.name} 遇到问题：${msg.slice(0, 120)}`, agent.color)
        this.jotAgent(agent, `${agent.name} 出错`, msg.slice(0, 2000))
        if (agent.origin) this.onOriginNote?.(agent.origin, `${agent.name} 遇到问题：${msg.slice(0, 200)}`)
      }
    } finally {
      this.agentAborts.delete(agentId)
    }
  }

  private runSubTool(agent: SubAgent, name: string, a: Record<string, any>): string {
    const d = this.store.data
    switch (name) {
      case 'report_progress': {
        const text = String(a.text ?? '').slice(0, 40)
        this.log(agent, 'progress', text, text)
        return 'ok'
      }
      case 'update_task': {
        const t = d.tasks.find((t) => t.id === a.task_id)
        if (!t) return '任务不存在'
        if (t.assigneeId && t.assigneeId !== agent.id) return '这项任务不归你负责'
        this.assignTasks(agent, [t.id])
        this.store.mutate(() => {
          t.status = a.status
          t.updatedAt = Date.now()
        })
        this.log(agent, 'tool', `${a.status === 'done' ? '完成' : a.status === 'doing' ? '着手' : '重置'}「${t.title}」`,
          a.status === 'doing' ? `着手「${t.title}」` : undefined)
        return 'ok'
      }
      case 'add_task': {
        const t: Task = {
          id: uid(),
          projectId: agent.projectId ?? '',
          title: String(a.title),
          status: 'todo',
          createdAt: Date.now(),
          updatedAt: Date.now()
        }
        this.store.mutate((d) => d.tasks.push(t))
        this.assignTasks(agent, [t.id])
        if (agent.projectId) this.reopenProject(agent.projectId)
        this.log(agent, 'tool', `新增待办「${t.title}」`)
        return JSON.stringify({ task_id: t.id })
      }
      case 'write_file': {
        const file = basename(String(a.filename || '交付物.md')).replace(/[\\/:*?"<>|]/g, '_')
        const dir = this.projectDir(agent.projectId)
        writeFileSync(join(dir, file), String(a.content ?? ''), 'utf8')
        this.store.mutate(() => {
          if (!agent.files.includes(file)) agent.files.push(file)
        })
        this.log(agent, 'file', `写入《${file}》`, `写入《${file}》`)
        return `已写入 ${file}`
      }
    }
    return `未知工具 ${name}`
  }

  private notifyDone(agent: SubAgent, st?: { done: number; back: number }): void {
    this.jotAgent(
      agent,
      `${agent.name} 交付成果${st ? `（完成 ${st.done} 项${st.back ? `，退回 ${st.back} 项` : ''}）` : ''}`,
      [
        agent.cwd ? `- 工作目录：${agent.cwd}` : '',
        agent.files.length ? `- 涉及文件：\n${agent.files.slice(0, 40).map((f) => `  - ${f}`).join('\n')}` : '',
        this.taskLines(agent),
        `\n### 成果\n\n${(agent.output ?? '').slice(0, 12000)}`
      ]
        .filter(Boolean)
        .join('\n')
    )
    const names = [...new Set(agent.files.map((f) => basename(f)))]
    const files = names.length ? `，交付 ${names.slice(0, 6).map((f) => `《${f}》`).join('')}${names.length > 6 ? ` 等 ${names.length} 个文件` : ''}` : ''
    const tally = st && st.back ? `（完成 ${st.done} 项，${st.back} 项未完成已退回待办）` : ''
    this.note(`${agent.name}（${agent.role}）完成了工作${tally}${files}。${(agent.output ?? '').slice(0, 160)}`, agent.color)
    if (agent.origin) this.onOriginNote?.(agent.origin, `${agent.name}完成了工作${tally}${files}。\n\n${(agent.output ?? '').slice(0, 1500)}`, this.deliverables(agent))
  }

  /** 子智能体交付的文件里，值得直接发回聊天的（报告、表格、图片等；编程智能体不发说明类文本） */
  private deliverables(agent: SubAgent): string[] {
    const base = agent.engine ? agent.cwd : this.projectPath(agent.projectId)
    const out: string[] = []
    for (const f of agent.files) {
      const p = isAbsolute(f) ? f : base ? join(base, f) : ''
      if (!p || out.includes(p) || !isDeliverable(p)) continue
      if (agent.engine && /\.(md|txt|html|csv)$/i.test(p)) continue
      try {
        if (!statSync(p).isFile()) continue
      } catch {
        continue
      }
      out.push(p)
      if (out.length >= 4) break
    }
    return out
  }

  private note(content: string, color?: string): void {
    const msg: ChatMessage = { id: uid(), role: 'note', content, createdAt: Date.now(), color }
    this.store.mutate((d) => d.messages.push(msg))
    this.emit({ type: 'note', message: msg })
  }

  stopAgent(id: string): void {
    this.agentAborts.get(id)?.abort()
    const proc = this.coderProcs.get(id)
    if (proc) killTree(proc)
  }

  // ───────────────────────── 编程智能体 ─────────────────────────
  private async runCoderAgent(agentId: string, followUp?: string): Promise<void> {
    const agent = this.store.data.agents.find((a) => a.id === agentId)
    if (!agent?.engine || !agent.cwd) return
    const d = this.store.data
    const project = d.projects.find((p) => p.id === agent.projectId)
    const open = d.tasks.filter((t) => agent.taskIds.includes(t.id) && t.status !== 'done')
    const labels = new Map(open.map((t, i) => [`T${i + 1}`, t.id]))
    const list = open.map((t, i) => `- [T${i + 1}] ${t.title}${t.detail ? '：' + t.detail : ''}`).join('\n')
    const name = defOf(agent.engine).name
    const resultRule = `最后，请在回复的最末尾单独输出一行逐项核对结果（不要放进代码块）：
XS_RESULT {"done":["T1"],"undone":[{"task":"T2","reason":"未完成的原因"}]}
${open.length ? '其中 T 编号对应上面的任务清单；确实完成并验证过的才算 done。' : '没有任务清单时输出 XS_RESULT {"done":[],"undone":[]}。'}`

    const home = this.projectPath(agent.projectId)
    const insideHome = agent.cwd === home || agent.cwd.startsWith(home + '/')
    // 在用户自己的文件夹里改动时，才需要一个放报告的项目目录；用完若为空则删掉
    const madeHome = !agent.readonly && !insideHome && !existsSync(home)
    if (!agent.readonly && !insideHome) mkdirSync(home, { recursive: true })
    const writeRule = agent.readonly
      ? `【只读任务】只能查看文件、搜索、运行不会改动任何东西的命令（如 ls、cat、grep、git status / log）。不要创建、修改或删除任何文件——包括总结、报告、说明文档；不要安装、升级或提交。结论直接写在回复里。`
      : insideHome
        ? `交付物直接写在工作目录里。`
        : `【文件规则】工作目录是用户自己的文件夹：只改动完成任务所必需的文件。不要在这里新建总结、报告、说明类文档（如 SUMMARY.md、REPORT.md、*_OVERVIEW.md）；工作总结直接写在回复里。确实需要单独保存的报告或笔记，写到玄枢的项目目录：${home}`
    const fresh = (extra = ''): string => `你正作为超级智能体「玄枢」派出的编程智能体「${agent.name}」工作。

项目：${project?.name ?? ''} — ${project?.description ?? ''}
工作目录：${agent.cwd}

${open.length ? '你负责的任务：\n' + list + '\n\n' : ''}具体要求：
${agent.instructions}
${extra}
${agent.readonly ? '请直接开始查看与分析。' : '请直接动手完成：可以创建和修改文件、安装依赖、运行命令与测试，直到可以交付。'}不要向用户提问；信息不足时做出合理假设并在总结中说明。
${writeRule}
完成后用中文给出简洁总结：${agent.readonly ? '看到了什么、结论是什么、依据在哪些文件里' : '做了什么、新增或修改了哪些文件、如何运行或验证、还有哪些遗留问题'}。
${resultRule}`

    const resumePrompt = (text: string): string => `【玄枢追加指令】${text}

${writeRule}

${open.length ? '当前仍未完成的任务：\n' + list + '\n\n' : ''}请在之前工作的基础上继续完成，然后用中文简要总结这一轮做了什么。
${resultRule}`

    this.store.mutate(() => {
      for (const t of open) {
        t.status = 'doing'
        t.note = undefined
        t.updatedAt = Date.now()
      }
    })
    this.log(agent, 'progress', `${name} ${followUp ? '继续工作' : '开始工作'} · ${agent.cwd}`)
    const before = snapshot(agent.cwd)

    const attempt = async (prompt: string, resume?: string): Promise<{ r: Awaited<RunHandle['done']>; stopped: boolean; events: number }> => {
      let events = 0
      const h = await runCoder({
        id: agent.engine!,
        settings: this.s,
        cwd: agent.cwd!,
        prompt,
        resume,
        autonomy: this.s.coderAutonomy,
        readonly: agent.readonly,
        addDirs: insideHome || agent.readonly ? [] : [home],
        onEvent: (ev) => {
          events++
          this.store.mutate(() => {
            if (ev.session) agent.sessionId = ev.session
            if (ev.activity) {
              agent.activity = ev.activity
              agent.status = ev.activity.startsWith('思考') ? 'thinking' : 'working'
            }
            if (ev.tokens) agent.tokens += ev.tokens
            if (ev.file && !agent.files.includes(ev.file)) agent.files.push(ev.file)
            agent.updatedAt = Date.now()
          })
          if (ev.log) this.log(agent, ev.log.kind, ev.log.text)
        }
      })
      this.coderProcs.set(agentId, h.proc)
      let stopped = false
      h.proc.once('exit', (_c, sig) => (stopped = sig === 'SIGTERM' || sig === 'SIGKILL'))
      const r = await h.done
      return { r, stopped, events }
    }

    try {
      let run: Awaited<ReturnType<typeof attempt>>
      if (followUp && agent.sessionId) {
        run = await attempt(resumePrompt(followUp), agent.sessionId)
        // 会话无法恢复时，带上之前的成果重新开始
        if (!run.stopped && (run.r.error || run.r.code !== 0) && run.events < 3) {
          this.log(agent, 'tool', '无法接续上次会话，改为带着上一轮成果重新开始')
          run = await attempt(fresh(`\n【上一轮成果】\n${(agent.output ?? '').slice(0, 1500)}\n\n【本轮追加指令】\n${followUp}\n`))
        }
      } else if (followUp) {
        run = await attempt(fresh(`\n【上一轮成果】\n${(agent.output ?? '').slice(0, 1500)}\n\n【本轮追加指令】\n${followUp}\n`))
      } else {
        run = await attempt(fresh())
      }
      const { r, stopped } = run

      if (stopped || agent.status === 'stopped') {
        this.log(agent, 'error', '已被叫停')
        this.jotAgent(agent, `${agent.name} 被叫停`, '工作未完成，相关待办已退回。')
        this.settleTasks(agent, new Set(), {}, `${agent.name} 被叫停，此项未完成`)
        this.store.mutate(() => {
          agent.status = 'stopped'
          agent.activity = '已停止'
        })
        return
      }
      if (r.error || (r.code !== 0 && !r.final)) {
        const msg = r.error || r.stderr.split('\n').slice(-3).join(' ') || `退出码 ${r.code}`
        throw new Error(msg)
      }

      // 逐项核对结果
      const m = r.final.match(/XS_RESULT\s*(\{[\s\S]*\})\s*$/)
      let doneIds: Set<string> | 'all' = 'all'
      const reasons: Record<string, string> = {}
      if (m) {
        try {
          const j = JSON.parse(m[1])
          doneIds = new Set((Array.isArray(j.done) ? j.done : []).map((x: string) => labels.get(String(x).trim()) ?? '').filter(Boolean))
          for (const u of Array.isArray(j.undone) ? j.undone : []) {
            const id = labels.get(String(u?.task ?? '').trim())
            if (id) reasons[id] = String(u.reason ?? '')
          }
        } catch {
          doneIds = 'all'
        }
      }
      if (doneIds === 'all' && open.length) this.log(agent, 'tool', '未提供逐项核对结果，按全部完成处理')
      const summary = r.final.replace(/\n?XS_RESULT[\s\S]*$/, '').trim()
      const after = snapshot(agent.cwd)
      const changed = [...after].filter(([f, mt]) => before.get(f) !== mt).map(([f]) => f)
      if (agent.readonly && changed.length) this.log(agent, 'error', `只读任务中仍有文件被改动：${changed.slice(0, 5).map((f) => basename(f)).join('、')}`)
      this.store.mutate(() => {
        for (const f of changed.slice(0, 40)) if (!agent.files.includes(f)) agent.files.push(f)
        agent.output = summary || '工作已完成。'
      })
      const st = this.settleTasks(agent, doneIds, reasons, `${agent.name} 本轮未完成此项`)
      this.store.mutate(() => {
        agent.status = 'done'
        agent.activity = st.back ? `已交付 · ${st.back} 项未完成` : '已交付'
      })
      this.log(agent, 'done', `提交成果 · 完成 ${st.done} 项${st.back ? `，退回 ${st.back} 项` : ''}`)
      this.notifyDone(agent, st)
    } catch (e: any) {
      const msg = e?.message ?? String(e)
      this.log(agent, 'error', msg.slice(0, 300))
      this.settleTasks(agent, new Set(), {}, `${agent.name} 出错：${msg.slice(0, 60)}`)
      this.store.mutate(() => {
        agent.status = 'error'
        agent.activity = '出错：' + msg.slice(0, 40)
      })
      this.note(`${agent.name}（${name}）遇到问题：${msg.slice(0, 160)}`, agent.color)
      this.jotAgent(agent, `${agent.name} 出错`, msg.slice(0, 2000))
      if (agent.origin) this.onOriginNote?.(agent.origin, `${agent.name} 遇到问题：${msg.slice(0, 200)}`)
    } finally {
      this.coderProcs.delete(agentId)
      if (madeHome) {
        try {
          rmdirSync(home)
        } catch {
          /* 目录里有报告文件，保留 */
        }
      }
    }
  }

  // ───────────────────────── 界面上的手动管理 ─────────────────────────
  addTask(projectId: string, title: string): void {
    if (!title.trim() || !this.store.data.projects.some((p) => p.id === projectId)) return
    this.store.mutate((d) => d.tasks.push({ id: uid(), projectId, title: title.trim(), status: 'todo', createdAt: Date.now(), updatedAt: Date.now() }))
    this.reopenProject(projectId)
    this.jot(projectId, `用户在看板上添加待办：${title.trim()}`)
  }

  updateTask(taskId: string, patch: { title?: string; status?: TaskStatus }): void {
    const t = this.store.data.tasks.find((t) => t.id === taskId)
    if (!t) return
    this.store.mutate(() => {
      if (patch.title?.trim()) t.title = patch.title.trim()
      if (patch.status) {
        t.status = patch.status
        t.note = undefined
      }
      t.updatedAt = Date.now()
    })
    if (patch.status && patch.status !== 'done') this.reopenProject(t.projectId)
    if (patch.status === 'done') this.checkClosure(t.projectId)
    this.jot(t.projectId, `用户在看板上${patch.status ? `把「${t.title}」标为${STATUS_CN[patch.status]}` : `把待办改名为「${t.title}」`}`)
  }

  deleteTask(taskId: string, byUser = true): void {
    const t = this.store.data.tasks.find((t) => t.id === taskId)
    if (t && byUser) this.jot(t.projectId, `用户在看板上删除待办：${t.title}`)
    this.store.mutate((d) => {
      d.tasks = d.tasks.filter((x) => x.id !== taskId)
      for (const a of d.agents) a.taskIds = a.taskIds.filter((x) => x !== taskId)
    })
    if (t) this.checkClosure(t.projectId)
  }

  updateProject(projectId: string, patch: { name?: string; status?: Project['status'] }): void {
    const p = this.store.data.projects.find((p) => p.id === projectId)
    if (!p) return
    this.store.mutate(() => {
      if (patch.name?.trim()) p.name = patch.name.trim()
      if (patch.status) p.status = patch.status
      if (patch.status === 'active') p.closurePrompted = false
    })
    if (patch.status) this.jot(p.id, `用户在看板上把项目标为${STATUS_CN[patch.status]}`)
  }

  removeAgent(id: string): void {
    const ag = this.store.data.agents.find((a) => a.id === id)
    if (!ag) return
    this.jotAgent(ag, `用户遣散了 ${ag.name}`)
    this.stopAgent(id)
    this.store.mutate((d) => {
      d.agents = d.agents.filter((a) => a.id !== id)
      delete d.agentHistory[id]
      for (const t of d.tasks)
        if (t.assigneeId === id) {
          t.assigneeId = undefined
          if (t.status === 'doing') t.status = 'todo'
        }
    })
    this.note(`用户遣散了子智能体 ${ag.name}，它已不复存在。`)
  }

  deleteProject(id: string, byUser = true): void {
    const p = this.store.data.projects.find((x) => x.id === id)
    if (!p) return
    const gone = this.store.data.agents.filter((a) => a.projectId === id).map((a) => a.name)
    this.jot(id, byUser ? '用户在看板上删除了项目' : '玄枢按用户要求删除了项目', `项目从看板移除${gone.length ? `，子智能体 ${gone.join('、')} 一并移除` : ''}。本日志与磁盘上的文件保留。`)
    for (const a of this.store.data.agents) if (a.projectId === id) this.stopAgent(a.id)
    this.store.mutate((d) => {
      for (const a of d.agents) if (a.projectId === id) delete d.agentHistory[a.id]
      d.projects = d.projects.filter((p) => p.id !== id)
      d.tasks = d.tasks.filter((t) => t.projectId !== id)
      d.agents = d.agents.filter((a) => a.projectId !== id)
    })
    if (byUser) this.note(`用户在看板上删除了项目「${p.name}」${gone.length ? `，子智能体 ${gone.join('、')} 一并移除，已不复存在` : ''}。`)
  }
}

/** 记录目录下文件的修改时间，用于找出编程智能体新增或改动的文件 */
const SKIP = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', 'out', 'target', '.cache'])
function snapshot(root: string): Map<string, number> {
  const map = new Map<string, number>()
  const walk = (dir: string, depth: number): void => {
    if (depth > 5 || map.size > 5000) return
    let entries: import('fs').Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name.startsWith('.DS_Store') || SKIP.has(e.name)) continue
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p, depth + 1)
      else if (e.isFile()) {
        try {
          map.set(p, statSync(p).mtimeMs)
        } catch {
          /* 忽略 */
        }
      }
    }
  }
  walk(root, 0)
  return map
}

/** 兜底：从指令中找出一个真实存在的目录 */
function guessDir(text: string): string | undefined {
  const re = /(~\/|\/)(?:[^\s，。、；：“”"'（）()<>]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    let p = m[0].replace(/^~(?=\/)/, homedir()).replace(/[.,;:!?]+$/, '')
    for (let i = 0; i < 4 && p.length > 1; i++) {
      try {
        if (statSync(p).isDirectory()) return p !== '/' && p !== homedir() ? p : undefined
      } catch {
        /* 继续向上 */
      }
      p = p.slice(0, p.lastIndexOf('/')) || '/'
    }
  }
  return undefined
}

/** 去掉模型偶尔模仿输出的系统附注 */
function stripTrace(text: string): string {
  return text.replace(/\n?〔本轮实际执行：[^〕]*〕/g, '').trim()
}

function shortPath(p: unknown): string {
  const s = String(p ?? '').replace(homedir(), '~')
  return s.length > 36 ? '…' + s.slice(-35) : s
}

const TOOLS_TOKENS = estimateText(JSON.stringify(MAIN_TOOLS))

function fmtTokens(n: number): string {
  return n >= 10000 ? `${(n / 10000).toFixed(1)} 万` : String(n)
}
