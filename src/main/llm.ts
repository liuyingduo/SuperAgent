// OpenAI 兼容的流式对话（DeepSeek）
export interface LLMToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: LLMToolCall[]
  tool_call_id?: string
  reasoning_content?: string
}

export interface ToolDef {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export interface StreamOptions {
  base: string
  key: string
  model: string
  messages: LLMMessage[]
  tools?: ToolDef[]
  thinking?: boolean
  signal?: AbortSignal
  onDelta?: (text: string) => void
  onReasoning?: (text: string) => void
}

export interface StreamResult {
  content: string
  reasoning: string
  toolCalls: LLMToolCall[]
  usage: number
  /** 本次请求实际的输入 token 数（官方计量） */
  promptTokens: number
}

const endpoint = (base: string): string => base.replace(/\/+$/, '') + '/chat/completions'

export async function chatStream(o: StreamOptions): Promise<StreamResult> {
  if (!o.key) throw new Error('尚未填写 DeepSeek API Key，请在右上角「设置」中填写。')
  const body: Record<string, unknown> = {
    model: o.model,
    messages: o.messages,
    stream: true,
    stream_options: { include_usage: true },
    thinking: { type: o.thinking ? 'enabled' : 'disabled' }
  }
  if (o.thinking) body.reasoning_effort = 'high'
  if (o.tools?.length) body.tools = o.tools

  const res = await fetch(endpoint(o.base), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${o.key}` },
    body: JSON.stringify(body),
    signal: o.signal
  })
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '')
    throw new Error(`DeepSeek 请求失败（${res.status}）：${text.slice(0, 300)}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let content = ''
  let reasoning = ''
  let usage = 0
  let promptTokens = 0
  const calls: LLMToolCall[] = []

  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') continue
      let json: any
      try {
        json = JSON.parse(data)
      } catch {
        continue
      }
      if (json.usage?.total_tokens) usage = json.usage.total_tokens
      if (json.usage?.prompt_tokens) promptTokens = json.usage.prompt_tokens
      const delta = json.choices?.[0]?.delta
      if (!delta) continue
      if (delta.reasoning_content) {
        reasoning += delta.reasoning_content
        o.onReasoning?.(delta.reasoning_content)
      }
      if (delta.content) {
        content += delta.content
        o.onDelta?.(delta.content)
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const i = tc.index ?? 0
          if (!calls[i]) calls[i] = { id: '', type: 'function', function: { name: '', arguments: '' } }
          if (tc.id) calls[i].id = tc.id
          if (tc.function?.name) calls[i].function.name += tc.function.name
          if (tc.function?.arguments) calls[i].function.arguments += tc.function.arguments
        }
      }
    }
  }
  return { content, reasoning, toolCalls: calls.filter(Boolean), usage, promptTokens }
}

export async function testChat(base: string, key: string, model: string): Promise<string> {
  let out = ''
  await chatStream({
    base,
    key,
    model,
    messages: [{ role: 'user', content: '用五个字以内回复：你好' }],
    onDelta: (t) => (out += t)
  })
  return out.trim()
}

export function parseArgs(s: string): Record<string, any> {
  try {
    return s ? JSON.parse(s) : {}
  } catch {
    return {}
  }
}
