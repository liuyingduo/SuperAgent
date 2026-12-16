/**
 * 主对话的只读文件工具：让玄枢自己就能看目录、读文件、找文件，
 * 小问题不必派编程智能体。只读，不做任何写入。
 */
import { closeSync, existsSync, openSync, readdirSync, readSync, realpathSync, statSync, type Stats } from 'fs'
import { homedir } from 'os'
import { basename, extname, isAbsolute, join, relative, resolve } from 'path'

const MAX_OUT = 14000
const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', '.next', '.cache', 'target', 'dist', 'build', 'out', '.idea', 'Pods', 'DerivedData'])

/** 含密钥或隐私的位置，内容会发给云端模型，一律不读 */
const BLOCKED: RegExp[] = [
  /\/\.ssh(\/|$)/,
  /\/\.gnupg(\/|$)/,
  /\/\.aws(\/|$)/,
  /\/Library\/Keychains(\/|$)/,
  /\/Library\/Cookies(\/|$)/,
  /\/Library\/Application Support\/玄枢 SuperAgent(\/|$)/,
  /\/\.claude\.json$/,
  /\/\.claude\/settings(\.local)?\.json$/,
  /\/\.codex\/auth\.json$/,
  /\/\.local\/share\/opencode\/auth\.json$/,
  /\/\.netrc$/,
  /\/\.npmrc$/,
  /(^|\/)\.env(\.[\w.-]+)?$/,
  /\.(pem|key|p12|pfx|keystore|mobileprovision)$/i,
  /(^|\/)id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/,
  /(^|\/)credentials(\.json)?$/i
]

export function resolveUserPath(p: string): string {
  let s = String(p ?? '').trim()
  if (!s) throw new Error('缺少路径')
  s = s.replace(/^~(?=$|\/)/, homedir())
  return isAbsolute(s) ? resolve(s) : resolve(homedir(), s)
}

function blocked(p: string): boolean {
  if (BLOCKED.some((re) => re.test(p))) return true
  try {
    const real = realpathSync(p)
    return real !== p && BLOCKED.some((re) => re.test(real))
  } catch {
    return false
  }
}

export function guard(p: string): void {
  if (blocked(p)) throw new Error(`出于隐私保护，不读取 ${p}（可能含密钥或凭据）`)
}

function statOf(p: string): Stats {
  if (!existsSync(p)) throw new Error(`不存在：${p}`)
  return statSync(p)
}

const size = (n: number): string => (n < 1024 ? `${n}B` : n < 1048576 ? `${(n / 1024).toFixed(1)}K` : `${(n / 1048576).toFixed(1)}M`)
const clip = (s: string): string => (s.length > MAX_OUT ? s.slice(0, MAX_OUT) + `\n…（已截断，共 ${s.length} 字）` : s)

export function listDir(path: string, depth = 1, showHidden = false): string {
  const root = resolveUserPath(path)
  guard(root)
  const st = statOf(root)
  if (!st.isDirectory()) return `${root} 是文件（${size(st.size)}），不是文件夹`
  const lines: string[] = [`${root}/`]
  let files = 0
  let dirs = 0
  let shown = 0
  const walk = (dir: string, level: number): void => {
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch (e: any) {
      lines.push(`${'  '.repeat(level)}（无法读取：${e?.code ?? e}）`)
      return
    }
    names = names.filter((n) => showHidden || !n.startsWith('.')).sort((a, b) => a.localeCompare(b))
    for (const n of names) {
      const full = join(dir, n)
      let s: Stats
      try {
        s = statSync(full)
      } catch {
        continue
      }
      const pad = '  '.repeat(level)
      if (s.isDirectory()) {
        dirs++
        let count = ''
        try {
          count = ` (${readdirSync(full).length} 项)`
        } catch {
          /* 忽略 */
        }
        if (shown++ < 400) lines.push(`${pad}${n}/${count}`)
        if (level + 1 < depth && !SKIP_DIRS.has(n)) walk(full, level + 1)
      } else {
        files++
        if (shown++ < 400) lines.push(`${pad}${n}  ${size(s.size)}`)
      }
    }
  }
  walk(root, 1)
  if (shown > 400) lines.push(`…（仅列出前 400 项）`)
  lines.push(`共 ${dirs} 个文件夹、${files} 个文件${showHidden ? '' : '（未含隐藏项）'}`)
  return clip(lines.join('\n'))
}

function looksBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 4096)
  let odd = 0
  for (let i = 0; i < n; i++) {
    const c = buf[i]
    if (c === 0) return true
    if (c < 7 || (c > 13 && c < 32)) odd++
  }
  return n > 0 && odd / n > 0.1
}

export function readFile(path: string, startLine = 1, maxLines = 400): string {
  const p = resolveUserPath(path)
  guard(p)
  const st = statOf(p)
  if (st.isDirectory()) return listDir(p, 1)
  const limit = 2 * 1024 * 1024
  const fd = openSync(p, 'r')
  const buf = Buffer.alloc(Math.min(st.size, limit))
  try {
    readSync(fd, buf, 0, buf.length, 0)
  } finally {
    closeSync(fd)
  }
  if (looksBinary(buf)) return `${basename(p)} 是二进制文件（${extname(p) || '无扩展名'}，${size(st.size)}），无法以文本读取`
  const all = buf.toString('utf8').split('\n')
  const from = Math.max(1, Math.floor(startLine))
  const to = Math.min(all.length, from + Math.max(1, Math.min(maxLines, 1000)) - 1)
  const body = all
    .slice(from - 1, to)
    .map((l, i) => `${String(from + i).padStart(5)}  ${l}`)
    .join('\n')
  const head = `${p}（${size(st.size)}，共 ${all.length} 行${st.size > limit ? '，仅读取前 2MB' : ''}）第 ${from}-${to} 行：`
  const tail = to < all.length ? `\n…还有 ${all.length - to} 行，可用 start_line=${to + 1} 继续读` : ''
  return clip(`${head}\n${body}${tail}`)
}

export function findFiles(path: string, name?: string, text?: string): string {
  const root = resolveUserPath(path)
  guard(root)
  if (!statOf(root).isDirectory()) throw new Error(`${root} 不是文件夹`)
  const nameRe = name ? globToRe(name) : null
  const needle = text?.trim().toLowerCase()
  const hits: string[] = []
  let scanned = 0
  const started = Date.now()
  const walk = (dir: string, level: number): void => {
    if (hits.length >= 200 || scanned > 20000 || level > 12 || Date.now() - started > 8000) return
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const n of names) {
      if (hits.length >= 200) return
      const full = join(dir, n)
      if (blocked(full)) continue
      let s: Stats
      try {
        s = statSync(full)
      } catch {
        continue
      }
      if (s.isDirectory()) {
        if (!SKIP_DIRS.has(n) && !n.startsWith('.')) walk(full, level + 1)
        continue
      }
      scanned++
      if (nameRe && !nameRe.test(n)) continue
      const rel = relative(root, full)
      if (!needle) {
        hits.push(`${rel}  ${size(s.size)}`)
        continue
      }
      if (s.size > 1024 * 1024) continue
      try {
        const fd = openSync(full, 'r')
        const buf = Buffer.alloc(s.size)
        readSync(fd, buf, 0, s.size, 0)
        closeSync(fd)
        if (looksBinary(buf)) continue
        const lines = buf.toString('utf8').split('\n')
        for (let i = 0; i < lines.length && hits.length < 200; i++) {
          if (lines[i].toLowerCase().includes(needle)) hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 160)}`)
        }
      } catch {
        /* 忽略无法读取的文件 */
      }
    }
  }
  walk(root, 0)
  const cond = [name && `文件名匹配 ${name}`, needle && `内容包含「${text}」`].filter(Boolean).join('，') || '全部文件'
  return clip(`在 ${root} 中查找（${cond}），扫描 ${scanned} 个文件，命中 ${hits.length} 处${hits.length >= 200 ? '（只显示前 200 处）' : ''}：\n${hits.join('\n') || '（没有找到）'}`)
}

function globToRe(g: string): RegExp {
  const s = g.trim()
  if (!/[*?]/.test(s)) return new RegExp(s.replace(/[.+^${}()|[\]\\]/g, '\\$&'), 'i')
  return new RegExp('^' + s.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i')
}
