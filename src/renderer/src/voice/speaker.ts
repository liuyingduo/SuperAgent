// 语音输出：分句合成、顺序播放、输出电平（驱动中央光球）
import { api } from '../api'

interface Item {
  id: string
  text: string
  /** 已到达、尚未排进播放的片段 */
  pcm: Float32Array[]
  encoded: Uint8Array[]
  done: boolean
  error?: string
  got: boolean
  wake?: () => void
}

let seq = 0

export class Speaker {
  level = 0
  onStart?: () => void
  onIdle?: () => void
  onError?: (msg: string) => void

  private ctx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private queue: Item[] = []
  private items = new Map<string, Item>()
  private running = false
  private gen = 0
  private sources = new Set<AudioBufferSourceNode>()
  private fallback = false
  private buf = new Float32Array(1024)
  private errShown = false

  constructor() {
    api.onTtsChunk((c) => {
      const it = this.items.get(c.reqId)
      if (!it) return
      if (c.bytes?.length) {
        it.got = true
        if (c.kind === 'encoded') it.encoded.push(c.bytes)
        else it.pcm.push(pcm16(c.bytes))
      }
      if (c.done) {
        it.done = true
        if (c.error && c.error !== 'aborted' && c.error !== 'nokey') it.error = c.error
        if (c.error === 'nokey') it.error = 'nokey'
      }
      it.wake?.()
    })
  }

  get busy(): boolean {
    return this.running || this.queue.length > 0
  }

  private ensure(): void {
    if (this.ctx) return
    this.ctx = new AudioContext()
    this.analyser = this.ctx.createAnalyser()
    this.analyser.fftSize = 1024
    this.analyser.connect(this.ctx.destination)
  }

  enqueue(text: string): void {
    const clean = speakable(text)
    if (!clean) return
    const it: Item = { id: `t${Date.now()}-${seq++}`, text: clean, pcm: [], encoded: [], done: false, got: false }
    this.items.set(it.id, it)
    this.queue.push(it)
    // 立即开始合成（与前一句的播放并行）
    void api.ttsStream(it.id, clean).catch((e) => {
      it.done = true
      it.error = String(e?.message ?? e)
      it.wake?.()
    })
    if (!this.running) void this.loop(this.gen)
  }

  stop(): void {
    this.gen++
    for (const it of this.queue) this.items.delete(it.id)
    this.queue = []
    void api.ttsCancel().catch(() => undefined)
    for (const s of this.sources) {
      try {
        s.stop()
      } catch {
        /* noop */
      }
    }
    this.sources.clear()
    speechSynthesis.cancel()
    if (this.running) {
      this.running = false
      this.onIdle?.()
    }
  }

  /** 每帧调用：更新输出电平 */
  sample(): number {
    if (this.analyser && this.sources.size) {
      this.analyser.getFloatTimeDomainData(this.buf)
      let s = 0
      for (let i = 0; i < this.buf.length; i++) s += this.buf[i] * this.buf[i]
      const target = Math.min(1, Math.sqrt(s / this.buf.length) * 5)
      this.level += (target - this.level) * 0.35
    } else if (this.fallback) {
      const t = performance.now() / 1000
      const target = 0.35 + 0.25 * Math.sin(t * 9) * Math.sin(t * 2.3) + 0.15 * Math.sin(t * 17)
      this.level += (Math.max(0, target) - this.level) * 0.3
    } else {
      this.level *= 0.9
    }
    return this.level
  }

  private async loop(gen: number): Promise<void> {
    this.running = true
    this.onStart?.()
    while (this.queue.length && gen === this.gen) {
      const it = this.queue[0]
      await this.playItem(it, gen)
      this.queue.shift()
      this.items.delete(it.id)
    }
    if (gen === this.gen) {
      this.running = false
      this.onIdle?.()
    }
  }

  /** 边收边播：PCM 片段无缝排进时间线 */
  private async playItem(it: Item, gen: number): Promise<void> {
    this.ensure()
    const ctx = this.ctx!
    if (ctx.state === 'suspended') await ctx.resume()
    let at = 0
    let last: Promise<void> = Promise.resolve()
    for (;;) {
      if (gen !== this.gen) return
      while (it.pcm.length) {
        const data = it.pcm.shift()!
        const b = ctx.createBuffer(1, data.length, 24000)
        b.copyToChannel(data as Float32Array<ArrayBuffer>, 0)
        at = Math.max(at, ctx.currentTime + 0.03)
        last = this.schedule(b, at)
        at += b.duration
      }
      while (it.encoded.length) {
        const bytes = it.encoded.shift()!
        try {
          const b = await ctx.decodeAudioData(bytes.slice().buffer)
          at = Math.max(at, ctx.currentTime + 0.03)
          last = this.schedule(b, at)
          at += b.duration
        } catch {
          /* 无法解码则跳过 */
        }
      }
      if (it.done) break
      await new Promise<void>((r) => {
        it.wake = r
        setTimeout(r, 800)
      })
      it.wake = undefined
    }
    if (gen !== this.gen) return
    if (!it.got) {
      if (it.error && it.error !== 'nokey' && !this.errShown) {
        this.errShown = true
        this.onError?.(it.error)
      }
      await this.speakSystem(it.text, gen)
      return
    }
    await last
  }

  private schedule(b: AudioBuffer, at: number): Promise<void> {
    return new Promise((resolve) => {
      const src = this.ctx!.createBufferSource()
      src.buffer = b
      src.connect(this.analyser!)
      src.onended = () => {
        this.sources.delete(src)
        resolve()
      }
      this.sources.add(src)
      src.start(at)
    })
  }

  /** 未配置语音合成时，回退到 macOS 系统语音 */
  private speakSystem(text: string, gen: number): Promise<void> {
    return new Promise((resolve) => {
      if (gen !== this.gen) return resolve()
      const u = new SpeechSynthesisUtterance(text)
      u.lang = 'zh-CN'
      const voices = speechSynthesis.getVoices()
      u.voice = voices.find((v) => /Tingting|婷婷|Lili|Meijia/.test(v.name)) ?? voices.find((v) => v.lang.startsWith('zh')) ?? null
      u.rate = 1.05
      this.fallback = true
      u.onend = u.onerror = () => {
        this.fallback = false
        resolve()
      }
      speechSynthesis.speak(u)
    })
  }
}

/** 去除 Markdown 与不适合朗读的符号 */
export function speakable(s: string): string {
  return s
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_~|#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 流式分句器：按中文标点切分出可朗读的句子 */
export class SentenceSplitter {
  private buf = ''
  private first = true
  push(delta: string): string[] {
    this.buf += delta
    const out: string[] = []
    const re = /[。！？!?；;\n]|[，,、：:](?=.)/g
    let last = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(this.buf))) {
      const end = m.index + 1
      const piece = this.buf.slice(last, end)
      const isSoft = /[，,、：:]/.test(m[0])
      // 第一句尽早开口：遇到逗号、够 6 个字就先读；之后的句子攒长一点，语气更自然
      if (isSoft && piece.length < (this.first ? 6 : 28)) continue
      if (speakable(piece).length >= 2) {
        out.push(piece)
        this.first = false
      }
      last = end
    }
    this.buf = this.buf.slice(last)
    return out
  }
  flush(): string {
    const r = this.buf
    this.buf = ''
    return r
  }
}

function pcm16(bytes: Uint8Array): Float32Array {
  const n = bytes.length >> 1
  const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 32768
  return out
}
