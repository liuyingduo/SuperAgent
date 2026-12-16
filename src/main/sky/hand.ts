// Sky 模式的「手」：常驻的原生小程序（native/xs-hand.swift），通过辅助功能接口读界面、做操作
import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { existsSync } from 'fs'
import { join } from 'path'
import { createInterface } from 'readline'

export interface HandItem {
  id: number
  role: string
  label?: string
  value?: string
  x: number
  y: number
  w: number
  h: number
  disabled?: boolean
  focused?: boolean
  selected?: boolean
  checked?: boolean
}

export interface Snapshot {
  app: string
  bundle: string
  pid: number
  window?: string
  frame?: [number, number, number, number]
  items: HandItem[]
  truncated?: boolean
}

export function handPath(): string {
  const packed = join(process.resourcesPath ?? '', 'bin', 'xs-hand')
  if (app.isPackaged && existsSync(packed)) return packed
  return join(app.getAppPath(), 'resources', 'bin', 'xs-hand')
}

export class Hand {
  private proc: ChildProcessWithoutNullStreams | null = null
  private seq = 0
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>()

  private ensure(): ChildProcessWithoutNullStreams {
    if (this.proc && this.proc.exitCode === null) return this.proc
    const p = spawn(handPath(), [], { stdio: ['pipe', 'pipe', 'pipe'] })
    createInterface({ input: p.stdout }).on('line', (line) => {
      let msg: any
      try {
        msg = JSON.parse(line)
      } catch {
        return
      }
      const w = this.waiting.get(msg.id)
      if (!w) return
      this.waiting.delete(msg.id)
      clearTimeout(w.timer)
      if (msg.ok) w.resolve(msg.result)
      else w.reject(new Error(String(msg.error ?? '操作失败')))
    })
    p.stderr.on('data', (d) => console.warn('[hand]', String(d).trim()))
    p.on('exit', () => {
      for (const w of this.waiting.values()) {
        clearTimeout(w.timer)
        w.reject(new Error('操控程序已退出'))
      }
      this.waiting.clear()
      if (this.proc === p) this.proc = null
    })
    this.proc = p
    return p
  }

  call<T = any>(cmd: string, args: Record<string, unknown> = {}, timeoutMs = 8000): Promise<T> {
    const p = this.ensure()
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(new Error('操作超时（目标应用没有响应）'))
      }, timeoutMs)
      this.waiting.set(id, { resolve, reject, timer })
      p.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n')
    })
  }

  stop(): void {
    this.proc?.kill()
    this.proc = null
  }
}

const ROLE_CN: Record<string, string> = {
  AXButton: '按钮',
  AXTextField: '输入框',
  AXTextArea: '文本区',
  AXSearchField: '搜索框',
  AXComboBox: '下拉输入',
  AXCheckBox: '勾选框',
  AXSwitch: '开关',
  AXToggle: '开关',
  AXRadioButton: '单选',
  AXPopUpButton: '下拉菜单',
  AXMenuButton: '菜单按钮',
  AXLink: '链接',
  AXTab: '标签页',
  AXSlider: '滑块',
  AXDisclosureTriangle: '展开',
  AXIncrementor: '步进',
  AXCell: '单元格',
  AXRow: '行',
  AXMenuItem: '菜单项',
  AXSegmentedControl: '分段',
  AXImage: '图片',
  AXStaticText: '文字',
  AXHeading: '标题',
  AXDockItem: '程序坞'
}

/** 把界面快照整理成给模型看的简洁文字 */
export function describe(s: Snapshot, maxChars = 3600): string {
  const head = `前台应用：${s.app || '未知'}${s.window ? ` · 窗口「${s.window}」` : ''}`
  if (!s.items.length) return `${head}\n（这个窗口读不到界面元素，可能是游戏、画布或远程桌面。需要时用 see_screen 并提出具体问题，或用 click_on 按描述点击。）`
  const lines: string[] = []
  let size = head.length
  for (const it of s.items) {
    const flags = [it.focused && '焦点', it.selected && '已选中', it.checked === true && '已勾选', it.checked === false && '未勾选', it.disabled && '不可用']
      .filter(Boolean)
      .join('·')
    const text = it.role === 'AXStaticText' || it.role === 'AXHeading'
    const line = text
      ? `  ${ROLE_CN[it.role]}：${it.label ?? ''}`
      : `#${it.id} ${ROLE_CN[it.role] ?? it.role.replace(/^AX/, '')}${it.label ? `「${it.label}」` : ''}${it.value ? ` 内容：${it.value}` : ''}${flags ? `（${flags}）` : ''}`
    if (size + line.length > maxChars) {
      lines.push('  …（还有更多元素未列出）')
      break
    }
    lines.push(line)
    size += line.length + 1
  }
  return `${head}\n${lines.join('\n')}`
}
