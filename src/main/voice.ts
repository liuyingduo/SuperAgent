// 阿里云百炼 · 语音识别与语音合成
// - Qwen-Audio 3.x 系列（默认）：qwen-audio-3.0-asr-flash / qwen-audio-3.0-tts-plus
// - Qwen3 系列（兼容）：qwen3-asr-flash / qwen3-tts-flash
import type { Settings } from '../shared/types'

const trim = (s: string): string => s.replace(/\/+$/, '')
const isAudioLine = (model: string): boolean => model.startsWith('qwen-audio') || model.startsWith('cosyvoice')

function need(s: Settings): void {
  if (!s.dashscopeKey) throw new Error('尚未填写阿里云百炼 API Key，请在「设置」中填写。')
}

/** 请求地址：填了业务空间 ID 时使用专属域名，否则使用通用接口地址 */
export function dashscopeHost(s: Settings): string {
  const ws = s.dashscopeWorkspace?.trim()
  if (ws) {
    const region = /intl|ap-southeast/.test(s.dashscopeBase) ? 'ap-southeast-1' : 'cn-beijing'
    return `https://${ws}.${region}.maas.aliyuncs.com`
  }
  // Token Plan 套餐 Key（sk-sp-）只能走套餐专用地址
  if (s.dashscopeKey.startsWith('sk-sp-') && /dashscope(-intl)?\.aliyuncs\.com/.test(s.dashscopeBase)) {
    return 'https://token-plan.maas.qianwenaiapi.com'
  }
  return trim(s.dashscopeBase)
}

async function post(s: Settings, url: string, body: unknown, label: string): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${s.dashscopeKey}`,
      'X-DashScope-SSE': 'disable'
    },
    body: JSON.stringify(body)
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${label}失败（${res.status}）：${text.slice(0, 240)}`)
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${label}返回异常：${text.slice(0, 160)}`)
  }
}

/** 从各种返回结构里取出识别文本 */
function pickText(json: any): string {
  const msg = json?.output?.choices?.[0]?.message ?? json?.choices?.[0]?.message
  const content = msg?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((c: any) => c?.text ?? '').join('')
  if (typeof json?.output?.text === 'string') return json.output.text
  if (typeof json?.text === 'string') return json.text
  const sentences = json?.output?.sentence ?? json?.output?.sentences ?? json?.sentence ?? json?.sentences
  if (Array.isArray(sentences)) return sentences.map((x: any) => x?.text ?? '').join('')
  if (sentences?.text) return sentences.text
  return ''
}

/** 语音识别：传入 16k 单声道 WAV 的 base64 */
export async function asr(s: Settings, wavBase64: string, sampleRate = 16000): Promise<string> {
  need(s)
  const dataUri = `data:audio/wav;base64,${wavBase64}`
  const audio = { type: 'input_audio', input_audio: { data: dataUri } }

  if (isAudioLine(s.asrModel)) {
    const json = await post(
      s,
      `${dashscopeHost(s)}/api/v1/services/aigc/multimodal-generation/generation`,
      {
        model: s.asrModel,
        input: { messages: [{ role: 'user', content: [audio] }] },
        parameters: { format: 'wav', sample_rate: String(sampleRate) }
      },
      '语音识别'
    )
    return pickText(json).trim()
  }

  const json = await post(
    s,
    `${dashscopeHost(s)}/compatible-mode/v1/chat/completions`,
    { model: s.asrModel, messages: [{ role: 'user', content: [audio] }], stream: false, asr_options: { enable_itn: true } },
    '语音识别'
  )
  return pickText(json).trim()
}

/** 语音合成：返回音频字节 */
export async function tts(s: Settings, text: string): Promise<Uint8Array> {
  need(s)
  const json = isAudioLine(s.ttsModel)
    ? await post(
        s,
        `${dashscopeHost(s)}/api/v1/services/audio/tts/SpeechSynthesizer`,
        { model: s.ttsModel, input: { text, voice: s.ttsVoice, format: 'wav', sample_rate: 24000 } },
        '语音合成'
      )
    : await post(
        s,
        `${dashscopeHost(s)}/api/v1/services/aigc/multimodal-generation/generation`,
        { model: s.ttsModel, input: { text, voice: s.ttsVoice, language_type: 'Chinese' } },
        '语音合成'
      )
  const audio = json.output?.audio
  if (audio?.data) return new Uint8Array(Buffer.from(audio.data, 'base64'))
  if (!audio?.url) throw new Error('语音合成未返回音频：' + JSON.stringify(json).slice(0, 160))
  const a = await fetch(audio.url)
  if (!a.ok) throw new Error(`音频下载失败（${a.status}）`)
  return new Uint8Array(await a.arrayBuffer())
}

/**
 * 流式语音合成：边合成边回调音频片段，首包约 0.5 秒。
 * Qwen-Audio 系列返回 24kHz 16bit 单声道 PCM；其他模型退回整段合成（kind=encoded）。
 */
export async function ttsStream(
  s: Settings,
  text: string,
  onChunk: (bytes: Uint8Array, kind: 'pcm' | 'encoded') => void,
  signal?: AbortSignal
): Promise<void> {
  need(s)
  if (!isAudioLine(s.ttsModel)) {
    onChunk(await tts(s, text), 'encoded')
    return
  }
  const res = await fetch(`${dashscopeHost(s)}/api/v1/services/audio/tts/SpeechSynthesizer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.dashscopeKey}`, 'X-DashScope-SSE': 'enable' },
    body: JSON.stringify({ model: s.ttsModel, input: { text, voice: s.ttsVoice, format: 'pcm', sample_rate: 24000 } }),
    signal
  })
  if (!res.ok || !res.body) {
    const t = await res.text().catch(() => '')
    throw new Error(`语音合成失败（${res.status}）：${t.slice(0, 240)}`)
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let carry: Uint8Array | null = null
  const emit = (b: Uint8Array): void => {
    // PCM 16bit 需按 2 字节对齐，奇数字节留到下一片
    let bytes = b
    if (carry) {
      const m = new Uint8Array(carry.length + b.length)
      m.set(carry)
      m.set(b, carry.length)
      bytes = m
      carry = null
    }
    if (bytes.length % 2) {
      carry = bytes.slice(-1)
      bytes = bytes.slice(0, -1)
    }
    if (bytes.length) onChunk(bytes, 'pcm')
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line.startsWith('data:')) continue
      let j: any
      try {
        j = JSON.parse(line.slice(5))
      } catch {
        continue
      }
      if (j.code && j.message) throw new Error(`语音合成失败：${j.code} ${j.message}`)
      const data = j.output?.audio?.data
      if (data) emit(new Uint8Array(Buffer.from(data, 'base64')))
    }
  }
}

/** 测试：先合成一句话，再把合成的音频送去识别，两条链路一起验证 */
export async function testDashscope(s: Settings): Promise<{ ok: boolean; detail: string }> {
  const bytes = await tts(s, '你好，我是玄枢。')
  const parts = [`语音合成正常（${s.ttsModel} · ${Math.round(bytes.length / 1024)} KB）`]
  try {
    const wav = Buffer.from(bytes).toString('base64')
    const heard = await asr(s, wav, 24000)
    parts.push(`语音识别正常（${s.asrModel}：「${heard || '空'}」）`)
  } catch (e: any) {
    parts.push(`语音识别失败：${e?.message ?? e}`)
    return { ok: false, detail: parts.join('；') }
  }
  return { ok: true, detail: parts.join('；') }
}

/** 合成一段 Ogg Opus 语音（飞书语音消息的格式），返回音频与时长 */
export async function ttsOpus(s: Settings, text: string): Promise<{ audio: Buffer; durationMs: number }> {
  need(s)
  const json = await post(
    s,
    `${dashscopeHost(s)}/api/v1/services/audio/tts/SpeechSynthesizer`,
    { model: isAudioLine(s.ttsModel) ? s.ttsModel : 'qwen-audio-3.0-tts-plus', input: { text, voice: s.ttsVoice, format: 'opus', sample_rate: 48000 } },
    '语音合成'
  )
  const a = json.output?.audio
  let audio: Buffer
  if (a?.data) audio = Buffer.from(a.data, 'base64')
  else if (a?.url) {
    const r = await fetch(a.url)
    if (!r.ok) throw new Error(`音频下载失败（${r.status}）`)
    audio = Buffer.from(await r.arrayBuffer())
  } else throw new Error('语音合成未返回音频')
  return { audio, durationMs: oggDurationMs(audio) }
}

/** Ogg 时长：最后一页的 granule position ÷ 48000 */
export function oggDurationMs(buf: Buffer): number {
  const i = buf.lastIndexOf('OggS')
  if (i < 0 || i + 14 > buf.length) return 0
  const g = Number(buf.readBigInt64LE(i + 6))
  return g > 0 ? Math.round((g / 48000) * 1000) : 0
}
