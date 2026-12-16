// 编程智能体：Claude Code / Codex / OpenCode / Antigravity
// 负责探测、一键安装、打开认证、以无界面模式启动并解析事件流
import { spawn, execFile, type ChildProcess } from 'child_process'
import { accessSync, constants, existsSync, readFileSync } from 'fs'
import { homedir } from 'os'
import { isAbsolute, join, resolve as resolvePath } from 'path'
import { createInterface } from 'readline'
import { loginEnv } from './env'
import type { CoderId, CoderInfo, CoderPref, CoderTest, Settings } from '../shared/types'

interface CoderDef {
  id: CoderId
  name: string
  vendor: string
  bin: string
  desc: string
  installCmd: string
  authCmd: string
  docs: string
  app?: string
}

export const CODERS: CoderDef[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    vendor: 'Anthropic',
    bin: 'claude',
    desc: '综合能力最强：复杂工程、跨文件重构、排查疑难问题',
    installCmd: 'curl -fsSL https://claude.ai/install.sh | bash',
    authCmd: 'claude',
    docs: 'https://docs.claude.com/en/docs/claude-code'
  },
  {
    id: 'codex',
    name: 'Codex',
    vendor: 'OpenAI',
    bin: 'codex',
    desc: '严谨细致：按需求实现功能、修复缺陷、代码审查',
    installCmd: 'npm install -g @openai/codex',
    authCmd: 'codex login',
    docs: 'https://developers.openai.com/codex/cli'
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    vendor: '开源 · SST',
    bin: 'opencode',
    desc: '开源免费，可接入任意模型（包括国产模型）',
    installCmd: 'npm install -g opencode-ai',
    authCmd: 'opencode auth login',
    docs: 'https://opencode.ai/docs'
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    vendor: 'Google',
    bin: 'agy',
    desc: 'Gemini 驱动：擅长前端界面、网页与多模态任务',
    installCmd: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    authCmd: 'agy',
    docs: 'https://antigravity.google/docs/cli',
    app: '/Applications/Antigravity.app'
  }
]

export const defOf = (id: CoderId): CoderDef => CODERS.find((c) => c.id === id)!

export function prefOf(s: Settings, id: CoderId): CoderPref {
  const p = s.coders?.[id]
  return { enabled: p?.enabled ?? true, model: p?.model ?? '', source: p?.source }
}

const home = homedir()
const readJson = (p: string): any => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

/** Claude Code 是否在本机配置了服务商（CC Switch 会写入 ~/.claude/settings.json） */
export function claudeConfigured(): 'ccswitch' | 'login' | null {
  const env = readJson(join(home, '.claude/settings.json'))?.env ?? {}
  if (env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY) return 'ccswitch'
  if (readJson(join(home, '.claude.json'))?.oauthAccount) return 'login'
  return null
}

/** Claude Code 实际使用的模型来源 */
export function claudeSource(s: Settings): 'native' | 'deepseek' {
  const p = prefOf(s, 'claude')
  if (p.source) return p.source
  return claudeConfigured() || !s.deepseekKey ? 'native' : 'deepseek'
}

function authOf(id: CoderId, s: Settings): Pick<CoderInfo, 'auth' | 'authLabel'> {
  switch (id) {
    case 'claude': {
      if (claudeSource(s) === 'deepseek') return s.deepseekKey ? { auth: 'ok', authLabel: '使用 DeepSeek 接口' } : { auth: 'missing', authLabel: '需要 DeepSeek Key' }
      const c = claudeConfigured()
      if (c === 'ccswitch') return { auth: 'ok', authLabel: '已通过本机配置（CC Switch）' }
      if (c === 'login') return { auth: 'ok', authLabel: '已登录账号' }
      return { auth: 'missing', authLabel: '未认证' }
    }
    case 'codex': {
      const ok = existsSync(join(home, '.codex/auth.json')) || /model_provider/.test(safeRead(join(home, '.codex/config.toml')))
      return ok ? { auth: 'ok', authLabel: '已认证' } : { auth: 'missing', authLabel: '未认证' }
    }
    case 'opencode': {
      const ok = existsSync(join(home, '.local/share/opencode/auth.json')) || existsSync(join(home, '.config/opencode/opencode.json'))
      return ok ? { auth: 'ok', authLabel: '已配置' } : { auth: 'missing', authLabel: '未配置模型服务' }
    }
    case 'antigravity':
      return { auth: 'unknown', authLabel: '首次运行时登录 Google 账号' }
  }
}

const safeRead = (p: string): string => {
  try {
    return readFileSync(p, 'utf8')
  } catch {
    return ''
  }
}

function which(bin: string, PATH: string): string | undefined {
  for (const dir of PATH.split(':')) {
    if (!dir) continue
    const p = join(dir, bin)
    try {
      accessSync(p, constants.X_OK)
      return p
    } catch {
      /* 继续 */
    }
  }
  return undefined
}

function version(path: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(path, ['--version'], { env, timeout: 8000 }, (_err, stdout, stderr) => {
      const line = String(stdout || stderr || '')
        .split('\n')
        .map((l) => l.trim())
        .find(Boolean)
      resolve(line ? line.replace(/\s*\(.*?\)\s*$/, '').slice(0, 40) : undefined)
    })
  })
}

export async function detectCoders(s: Settings, force = false): Promise<CoderInfo[]> {
  const env = await loginEnv(force)
  return Promise.all(
    CODERS.map(async (d) => {
      const path = which(d.bin, env.PATH ?? '')
      const info: CoderInfo = {
        id: d.id,
        name: d.name,
        vendor: d.vendor,
        desc: d.desc,
        installed: !!path,
        appOnly: !path && !!d.app && existsSync(d.app),
        path,
        version: path ? await version(path, env) : undefined,
        ...authOf(d.id, s),
        installCmd: d.installCmd,
        authCmd: d.authCmd,
        docs: d.docs
      }
      return info
    })
  )
}

/** 一键安装：在登录 shell 中执行官方安装命令，实时回传输出 */
export async function installCoder(id: CoderId, onLine: (line: string) => void): Promise<CoderTest> {
  const d = defOf(id)
  const env = await loginEnv()
  onLine(`$ ${d.installCmd}`)
  return new Promise((resolve) => {
    const shell = process.env.SHELL || '/bin/zsh'
    const p = spawn(shell, ['-lc', d.installCmd], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    const pipe = (stream: NodeJS.ReadableStream): void => {
      createInterface({ input: stream }).on('line', (l) => {
        // eslint-disable-next-line no-control-regex
        const clean = l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trimEnd()
        if (clean) onLine(clean)
      })
    }
    pipe(p.stdout)
    pipe(p.stderr)
    p.on('close', async (code) => {
      const env2 = await loginEnv(true)
      const path = which(d.bin, env2.PATH ?? '')
      if (code === 0 && path) resolve({ ok: true, detail: `安装完成：${path}` })
      else if (code === 0) resolve({ ok: false, detail: '安装命令已完成，但没有找到可执行文件，请重新探测或重启应用。' })
      else resolve({ ok: false, detail: `安装失败（退出码 ${code}），请查看上方日志。` })
    })
    p.on('error', (e) => resolve({ ok: false, detail: e.message }))
  })
}

/** 打开「终端」运行认证命令，由用户完成登录 */
export async function openAuthTerminal(id: CoderId): Promise<void> {
  const d = defOf(id)
  const env = await loginEnv()
  const path = which(d.bin, env.PATH ?? '') ?? d.bin
  const cmd = d.authCmd.replace(new RegExp('^' + d.bin), `'${path}'`)
  const script = `tell application "Terminal"
  activate
  do script "cd ~ && ${cmd.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"
end tell`
  await new Promise<void>((resolve) => execFile('osascript', ['-e', script], () => resolve()))
}

// ───────────────────────── 运行 ─────────────────────────

export interface CoderEvent {
  text?: string // 一段完整的回复文本
  delta?: string // 增量文本
  activity?: string
  log?: { kind: 'think' | 'tool' | 'file'; text: string }
  file?: string
  final?: string
  error?: string
  tokens?: number
  session?: string
}

interface RunOptions {
  id: CoderId
  settings: Settings
  cwd: string
  prompt: string
  autonomy: boolean
  /** 继续之前的会话 */
  resume?: string
  /** 只读：禁止改动文件 */
  readonly?: boolean
  /** 额外允许写入的目录（如玄枢的项目目录） */
  addDirs?: string[]
  onEvent: (e: CoderEvent) => void
}

export interface RunHandle {
  proc: ChildProcess
  done: Promise<{ code: number | null; final: string; error?: string; stderr: string }>
}

const brief = (input: any): string => {
  if (!input || typeof input !== 'object') return ''
  const v = input.command ?? input.cmd ?? input.file_path ?? input.filePath ?? input.path ?? input.pattern ?? input.url ?? input.query ?? input.description ?? ''
  return String(Array.isArray(v) ? v.join(' ') : v)
    .replace(/\s+/g, ' ')
    .slice(0, 60)
}

const TOOL_CN: Record<string, string> = {
  bash: '运行',
  shell: '运行',
  read: '阅读',
  write: '写入',
  edit: '修改',
  multiedit: '修改',
  glob: '查找',
  grep: '搜索',
  ls: '浏览',
  list: '浏览',
  webfetch: '浏览网页',
  websearch: '联网搜索',
  todowrite: '规划',
  task: '分派子任务',
  patch: '修改'
}
const toolLabel = (name: string, input: any): string => {
  const key = name.toLowerCase().replace(/[^a-z]/g, '')
  const cn = TOOL_CN[key] ?? name
  const b = brief(input)
  return b ? `${cn} · ${b}` : cn
}
const isWrite = (name: string): boolean => /^(write|edit|multiedit|notebookedit|patch|apply_?patch|create|str_replace)/i.test(name)

function interpret(id: CoderId, e: any): CoderEvent[] {
  const out: CoderEvent[] = []
  if (!e || typeof e !== 'object') return out
  const t = String(e.type ?? '')

  if (id === 'claude') {
    if (e.session_id && (t === 'system' || t === 'result')) out.push({ session: e.session_id })
    if (t === 'assistant') {
      for (const c of e.message?.content ?? []) {
        if (c.type === 'text' && c.text?.trim()) out.push({ text: c.text, activity: '撰写 · ' + c.text.replace(/\s+/g, ' ').slice(-24) })
        if (c.type === 'thinking') out.push({ activity: '思考中' })
        if (c.type === 'tool_use') {
          const label = toolLabel(c.name, c.input)
          out.push({ activity: label, log: { kind: isWrite(c.name) ? 'file' : 'tool', text: label } })
          if (isWrite(c.name) && (c.input?.file_path || c.input?.notebook_path)) out.push({ file: c.input.file_path ?? c.input.notebook_path })
        }
      }
    } else if (t === 'result') {
      const u = e.usage ?? {}
      out.push({ tokens: (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) })
      if (e.is_error || (e.subtype && e.subtype !== 'success')) out.push({ error: String(e.result ?? e.subtype) })
      else out.push({ final: String(e.result ?? '') })
    }
    return out
  }

  if (id === 'codex') {
    if (t === 'thread.started' && e.thread_id) out.push({ session: e.thread_id })
    const item = e.item
    if (item && (t === 'item.started' || t === 'item.updated' || t === 'item.completed')) {
      const done = t === 'item.completed'
      switch (item.type) {
        case 'agent_message':
          if (done && item.text) out.push({ text: item.text, activity: '撰写 · ' + String(item.text).replace(/\s+/g, ' ').slice(-24) })
          break
        case 'reasoning':
          out.push({ activity: '思考 · ' + String(item.text ?? '').replace(/[*#\s]+/g, ' ').trim().slice(0, 24) })
          break
        case 'command_execution':
          if (!done) out.push({ activity: '运行 · ' + String(item.command ?? '').slice(0, 50) })
          else out.push({ log: { kind: 'tool', text: `运行 · ${String(item.command ?? '').slice(0, 80)}${item.exit_code != null ? `（退出码 ${item.exit_code}）` : ''}` } })
          break
        case 'file_change':
          if (done)
            for (const c of item.changes ?? []) {
              out.push({ file: c.path, log: { kind: 'file', text: `${c.kind === 'add' ? '新增' : c.kind === 'delete' ? '删除' : '修改'} · ${c.path}` } })
            }
          break
        case 'web_search':
          out.push({ activity: '联网搜索 · ' + String(item.query ?? '').slice(0, 40) })
          break
        case 'mcp_tool_call':
          out.push({ activity: `${item.server ?? ''} · ${item.tool ?? ''}` })
          break
        case 'error':
          if (item.message) out.push({ log: { kind: 'tool', text: '提示 · ' + item.message } })
          break
      }
    } else if (t === 'turn.completed') {
      const u = e.usage ?? {}
      out.push({ tokens: (u.input_tokens ?? 0) + (u.output_tokens ?? 0) })
    } else if (t === 'turn.failed') {
      out.push({ error: e.error?.message ?? '任务失败' })
    } else if (t === 'error') {
      out.push({ error: e.message ?? '出错' })
    }
    return out
  }

  if (id === 'opencode') {
    const part = e.part ?? {}
    const sid = e.sessionID ?? part.sessionID
    if (sid) out.push({ session: sid })
    if (t === 'text' || part.type === 'text') {
      if (part.text) out.push({ text: part.text, activity: '撰写 · ' + String(part.text).replace(/\s+/g, ' ').slice(-24) })
    } else if (t === 'tool_use' || part.type === 'tool') {
      const name = part.tool ?? 'tool'
      const input = part.state?.input
      const label = part.state?.title ? `${toolLabel(name, null)} · ${part.state.title}` : toolLabel(name, input)
      out.push({ activity: label, log: { kind: isWrite(name) ? 'file' : 'tool', text: label } })
      if (isWrite(name) && (input?.filePath || input?.file_path)) out.push({ file: input.filePath ?? input.file_path })
    } else if (t === 'reasoning' || part.type === 'reasoning') {
      out.push({ activity: '思考中' })
    } else if (t === 'step_finish' || part.type === 'step-finish') {
      const tk = part.tokens ?? {}
      out.push({ tokens: (tk.input ?? 0) + (tk.output ?? 0) })
    } else if (t === 'error' || e.error) {
      const err = e.error ?? {}
      out.push({ error: err.data?.message ?? err.message ?? err.name ?? JSON.stringify(err).slice(0, 200) })
    }
    return out
  }

  // antigravity（stream-json，形态与 Gemini CLI 相近）
  const sid = e.session_id ?? e.conversation_id ?? e.conversationId
  if (sid) out.push({ session: String(sid) })
  if (t === 'message' && (e.role ?? 'assistant') === 'assistant') {
    const c = typeof e.content === 'string' ? e.content : Array.isArray(e.content) ? e.content.map((x: any) => x?.text ?? '').join('') : ''
    if (c) out.push(e.delta ? { delta: c, activity: '撰写中' } : { text: c, activity: '撰写 · ' + c.replace(/\s+/g, ' ').slice(-24) })
  } else if (t === 'tool_use' || t === 'tool_call') {
    const name = e.tool_name ?? e.name ?? 'tool'
    const input = e.parameters ?? e.args ?? e.input
    const label = toolLabel(name, input)
    out.push({ activity: label, log: { kind: isWrite(name) ? 'file' : 'tool', text: label } })
    if (isWrite(name) && (input?.file_path || input?.path)) out.push({ file: input.file_path ?? input.path })
  } else if (t === 'result') {
    if (e.status && e.status !== 'success') out.push({ error: e.error?.message ?? String(e.status) })
    else if (e.response || e.result) out.push({ final: String(e.response ?? e.result) })
    const st = e.stats ?? {}
    if (st.total_tokens) out.push({ tokens: st.total_tokens })
  } else if (t === 'error') {
    out.push({ error: e.message ?? e.error?.message ?? '出错' })
  }
  return out
}

async function buildCommand(o: RunOptions): Promise<{ cmd: string; args: string[]; env: NodeJS.ProcessEnv }> {
  const s = o.settings
  const pref = prefOf(s, o.id)
  const base = await loginEnv()
  const env: NodeJS.ProcessEnv = { ...base }
  const path = which(defOf(o.id).bin, env.PATH ?? '')
  if (!path) throw new Error(`尚未安装 ${defOf(o.id).name}，请在「设置 › 编程智能体」中一键安装。`)
  const model = pref.model.trim()

  switch (o.id) {
    case 'claude': {
      if (claudeSource(s) === 'deepseek') {
        if (!s.deepseekKey) throw new Error('Claude Code 设为使用 DeepSeek，但尚未填写 DeepSeek Key。')
        env.ANTHROPIC_BASE_URL = s.deepseekBase.replace(/\/+$/, '') + '/anthropic'
        env.ANTHROPIC_AUTH_TOKEN = s.deepseekKey
        env.ANTHROPIC_MODEL = model || s.subModel
        env.ANTHROPIC_SMALL_FAST_MODEL = s.mainModel
        env.ANTHROPIC_DEFAULT_HAIKU_MODEL = s.mainModel
        delete env.ANTHROPIC_API_KEY
      }
      const args = ['-p', o.prompt, '--output-format', 'stream-json', '--verbose']
      args.push(...(o.autonomy ? ['--dangerously-skip-permissions'] : ['--permission-mode', 'acceptEdits']))
      if (o.readonly) args.push('--disallowedTools', 'Edit,Write,MultiEdit,NotebookEdit')
      else for (const d of o.addDirs ?? []) args.push('--add-dir', d)
      if (model && claudeSource(s) === 'native') args.push('--model', model)
      if (o.resume) args.push('--resume', o.resume)
      return { cmd: path, args, env }
    }
    case 'codex': {
      const args = ['exec', '--json', '--skip-git-repo-check', '-C', o.cwd]
      if (o.readonly) args.push('--sandbox', 'read-only')
      else args.push(o.autonomy ? '--dangerously-bypass-approvals-and-sandbox' : '--full-auto')
      if (model) args.push('-m', model)
      if (o.resume) args.push('resume', o.resume)
      args.push(o.prompt)
      return { cmd: path, args, env }
    }
    case 'opencode': {
      const args = ['run', '--format', 'json']
      if (model) args.push('-m', model)
      if (o.resume) args.push('--session', o.resume)
      args.push(o.prompt)
      if (o.readonly) env.OPENCODE_PERMISSION = JSON.stringify({ edit: 'deny', bash: o.autonomy ? 'allow' : 'ask', webfetch: 'allow' })
      else if (o.autonomy) env.OPENCODE_PERMISSION = JSON.stringify({ edit: 'allow', bash: 'allow', webfetch: 'allow' })
      return { cmd: path, args, env }
    }
    case 'antigravity': {
      const args = ['-p', o.prompt, '--output-format', 'stream-json']
      if (o.autonomy) args.push('--dangerously-skip-permissions')
      if (model) args.push('--model', model)
      if (o.resume) args.push('--conversation', o.resume)
      return { cmd: path, args, env }
    }
  }
}

export async function runCoder(o: RunOptions): Promise<RunHandle> {
  const { cmd, args, env } = await buildCommand(o)
  const proc = spawn(cmd, args, { cwd: o.cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let final = ''
  let lastText = ''
  let error: string | undefined
  let stderr = ''

  createInterface({ input: proc.stdout! }).on('line', (line) => {
    const l = line.trim()
    if (!l) return
    let json: any
    try {
      json = JSON.parse(l)
    } catch {
      // 非 JSON 输出：当作普通文本
      lastText = (lastText + '\n' + l).trim().slice(-4000)
      o.onEvent({ activity: '输出 · ' + l.slice(0, 30) })
      return
    }
    for (const ev of interpret(o.id, json)) {
      if (ev.text) lastText = ev.text
      if (ev.delta) lastText += ev.delta
      if (ev.final) final = ev.final
      if (ev.error) error = ev.error
      if (ev.file && !isAbsolute(ev.file)) ev.file = resolvePath(o.cwd, ev.file)
      o.onEvent(ev)
    }
  })
  proc.stderr!.on('data', (d) => (stderr = (stderr + d).slice(-4000)))

  const done = new Promise<{ code: number | null; final: string; error?: string; stderr: string }>((resolve) => {
    proc.on('close', (code) => resolve({ code, final: (final || lastText).trim(), error, stderr: stderr.trim() }))
    proc.on('error', (e) => resolve({ code: -1, final: '', error: e.message, stderr }))
  })
  return { proc, done }
}

export function killTree(proc: ChildProcess): void {
  try {
    if (proc.pid) process.kill(-proc.pid, 'SIGTERM')
  } catch {
    try {
      proc.kill('SIGTERM')
    } catch {
      /* noop */
    }
  }
}

/** 连通性测试：在临时目录让它只回复一句话 */
export async function testCoder(id: CoderId, s: Settings, tmpDir: string): Promise<CoderTest> {
  try {
    const h = await runCoder({
      id,
      settings: s,
      cwd: tmpDir,
      prompt: '这是一次连通性测试。不要调用任何工具，也不要读写文件，只回复两个字母：OK',
      autonomy: false,
      onEvent: () => {}
    })
    const timer = setTimeout(() => killTree(h.proc), 120000)
    const r = await h.done
    clearTimeout(timer)
    if (r.error) return { ok: false, detail: r.error.slice(0, 240) }
    if (r.code !== 0) return { ok: false, detail: (r.stderr || `退出码 ${r.code}`).split('\n').slice(-3).join(' ').slice(0, 240) }
    if (/not logged in|please run \/login|unauthorized|authentication/i.test(r.final)) return { ok: false, detail: r.final.slice(0, 200) }
    return { ok: true, detail: `连通正常，回复：「${r.final.slice(0, 40) || '（空）'}」` }
  } catch (e: any) {
    return { ok: false, detail: e?.message ?? String(e) }
  }
}
