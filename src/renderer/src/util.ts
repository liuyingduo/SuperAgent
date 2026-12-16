import type { AgentStatus } from '../../shared/types'

export const AGENT_STATUS: Record<AgentStatus, string> = {
  idle: '待命',
  thinking: '思考中',
  working: '工作中',
  done: '已交付',
  error: '出错',
  stopped: '已停止'
}

export function ago(t: number): string {
  const s = Math.max(0, (Date.now() - t) / 1000)
  if (s < 45) return '刚刚'
  if (s < 3600) return `${Math.round(s / 60)} 分钟前`
  if (s < 86400) return `${Math.round(s / 3600)} 小时前`
  return `${Math.round(s / 86400)} 天前`
}

export const pad2 = (n: number): string => String(n).padStart(2, '0')

export const basename = (p: string): string => p.split('/').filter(Boolean).pop() ?? p
