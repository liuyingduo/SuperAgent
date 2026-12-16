// 解析用户登录 shell 的环境变量：从 Finder 启动的应用拿不到终端里的 PATH 与代理设置
import { spawn } from 'child_process'
import { homedir } from 'os'
import { join } from 'path'

let cached: Promise<NodeJS.ProcessEnv> | null = null

/** 去掉宿主进程里可能干扰子进程的变量（例如在其他智能体里启动时继承的 CLAUDE_* / ANTHROPIC_*） */
function cleanBase(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDECODE|CLAUDE_|ANTHROPIC_|ELECTRON_|VITE_)/.test(k)) continue
    env[k] = v
  }
  return env
}

const EXTRA_DIRS = [
  join(homedir(), '.local/bin'),
  join(homedir(), '.claude/local'),
  join(homedir(), '.opencode/bin'),
  join(homedir(), '.npm-global/bin'),
  join(homedir(), '.bun/bin'),
  join(homedir(), '.cargo/bin'),
  '/opt/homebrew/bin',
  '/opt/homebrew/sbin',
  '/usr/local/bin',
  '/usr/bin',
  '/bin',
  '/usr/sbin',
  '/sbin'
]

function readLoginEnv(base: NodeJS.ProcessEnv): Promise<Record<string, string>> {
  return new Promise((resolve) => {
    const shell = process.env.SHELL || '/bin/zsh'
    const marker = '__XUANSHU_ENV__'
    const p = spawn(shell, ['-ilc', `echo ${marker}; env; echo ${marker}`], { env: base, stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    const timer = setTimeout(() => p.kill('SIGKILL'), 6000)
    p.stdout.on('data', (d) => (out += d))
    p.on('close', () => {
      clearTimeout(timer)
      const parts = out.split(marker)
      const body = parts.length >= 3 ? parts[1] : ''
      const env: Record<string, string> = {}
      for (const line of body.split('\n')) {
        const i = line.indexOf('=')
        if (i > 0) env[line.slice(0, i)] = line.slice(i + 1)
      }
      resolve(env)
    })
    p.on('error', () => resolve({}))
  })
}

export function loginEnv(force = false): Promise<NodeJS.ProcessEnv> {
  if (!cached || force) {
    cached = (async () => {
      const base = cleanBase()
      const login = await readLoginEnv(base)
      for (const k of Object.keys(login)) if (/^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_SSE_PORT)$/.test(k)) delete login[k]
      const env: NodeJS.ProcessEnv = { ...base, ...login }
      const dirs = [...(env.PATH ?? '').split(':'), ...EXTRA_DIRS].filter(Boolean)
      env.PATH = [...new Set(dirs)].join(':')
      return env
    })()
  }
  return cached
}
