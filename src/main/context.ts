/**
 * 上下文长度管理。
 * 窗口大小来自 DeepSeek 官方「模型 & 价格」页：deepseek-flash 与 deepseek-v4-pro 均为 1M tokens。
 * Token 估算采用官方「Token 用量计算」给出的经验值：1 个中文字符 ≈ 0.6 token，1 个英文字符 ≈ 0.3 token。
 */
import type { Settings } from '../shared/types'
import type { LLMMessage } from './llm'

const WINDOWS: Record<string, number> = {
  'deepseek-flash': 1_000_000,
  'deepseek-v4-pro': 1_000_000,
  'deepseek-v4-flash': 1_000_000
}

export const DEFAULT_WINDOW = 1_000_000

export function contextWindow(s: Settings, model: string): number {
  if (s.contextWindow && s.contextWindow > 0) return s.contextWindow
  return WINDOWS[model] ?? DEFAULT_WINDOW
}

export function compactThreshold(s: Settings, model: string): number {
  const ratio = s.compactAt > 0.3 && s.compactAt < 1 ? s.compactAt : 0.9
  return Math.floor(contextWindow(s, model) * ratio)
}

const CJK = /[⺀-鿿가-힯豈-﫿＀-￯]/g

export function estimateText(text: string): number {
  if (!text) return 0
  const cjk = text.match(CJK)?.length ?? 0
  return Math.ceil(cjk * 0.6 + (text.length - cjk) * 0.3)
}

export function estimateMessages(msgs: LLMMessage[]): number {
  let n = 0
  for (const m of msgs) {
    n += 4
    if (typeof m.content === 'string') n += estimateText(m.content)
    if (m.tool_calls) n += estimateText(JSON.stringify(m.tool_calls))
    if (m.reasoning_content) n += estimateText(m.reasoning_content)
  }
  return n
}
