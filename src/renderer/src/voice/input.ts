// 麦克风输入：电平、语音活动检测（VAD）、16kHz WAV 编码

export class VoiceInput {
  level = 0
  speaking = false
  onSpeechStart?: () => void
  onUtterance?: (wavBase64: string, durationMs: number) => void

  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private proc: ScriptProcessorNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private paused = false
  private floor = 0.008
  private above = 0
  private silenceMs = 0
  private chunks: Float32Array[] = []
  private preroll: Float32Array[] = []

  get active(): boolean {
    return !!this.ctx
  }

  async start(): Promise<void> {
    if (this.ctx) return
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
    })
    this.ctx = new AudioContext()
    this.source = this.ctx.createMediaStreamSource(this.stream)
    this.proc = this.ctx.createScriptProcessor(2048, 1, 1)
    const mute = this.ctx.createGain()
    mute.gain.value = 0
    this.source.connect(this.proc)
    this.proc.connect(mute)
    mute.connect(this.ctx.destination)
    this.proc.onaudioprocess = (e) => this.process(e.inputBuffer.getChannelData(0))
    this.paused = false
  }

  stop(): void {
    this.proc?.disconnect()
    this.source?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.ctx = null
    this.stream = null
    this.proc = null
    this.source = null
    this.reset()
    this.level = 0
  }

  /** 暂停语音检测（如助手正在说话或正在识别时） */
  pause(): void {
    this.paused = true
    this.reset()
  }

  resume(): void {
    this.paused = false
    this.reset()
  }

  private reset(): void {
    this.speaking = false
    this.above = 0
    this.silenceMs = 0
    this.chunks = []
    this.preroll = []
  }

  private process(input: Float32Array): void {
    const data = new Float32Array(input)
    let sum = 0
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i]
    const rms = Math.sqrt(sum / data.length)
    const target = Math.min(1, Math.pow(rms * 9, 0.8))
    this.level += (target - this.level) * (target > this.level ? 0.5 : 0.15)

    if (this.paused || !this.ctx) return
    const chunkMs = (data.length / this.ctx.sampleRate) * 1000
    if (!this.speaking) this.floor = Math.max(0.003, Math.min(0.05, this.floor * 0.97 + rms * 0.03))
    const threshold = Math.max(0.014, this.floor * 3)

    if (!this.speaking) {
      this.preroll.push(data)
      if (this.preroll.length > 8) this.preroll.shift()
      this.above = rms > threshold ? this.above + 1 : 0
      if (this.above >= 3) {
        this.speaking = true
        this.chunks = [...this.preroll]
        this.silenceMs = 0
        this.onSpeechStart?.()
      }
      return
    }

    this.chunks.push(data)
    this.silenceMs = rms < threshold * 0.75 ? this.silenceMs + chunkMs : 0
    const duration = this.chunks.length * chunkMs
    if (this.silenceMs > 700 || duration > 30000) {
      const chunks = this.chunks
      const sr = this.ctx.sampleRate
      this.reset()
      if (duration - this.silenceMs > 450 || duration > 700) {
        this.onUtterance?.(encodeWav(chunks, sr, 16000), duration)
      }
    }
  }
}

function encodeWav(chunks: Float32Array[], inRate: number, outRate: number): string {
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const merged = new Float32Array(total)
  let off = 0
  for (const c of chunks) {
    merged.set(c, off)
    off += c.length
  }
  const ratio = inRate / outRate
  const outLen = Math.floor(total / ratio)
  const pcm = new Int16Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.min(total, Math.floor((i + 1) * ratio))
    let acc = 0
    for (let j = start; j < end; j++) acc += merged[j]
    const s = Math.max(-1, Math.min(1, acc / Math.max(1, end - start)))
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff
  }
  const buf = new ArrayBuffer(44 + pcm.length * 2)
  const v = new DataView(buf)
  const w = (o: number, s: string): void => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)))
  w(0, 'RIFF')
  v.setUint32(4, 36 + pcm.length * 2, true)
  w(8, 'WAVE')
  w(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, outRate, true)
  v.setUint32(28, outRate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  w(36, 'data')
  v.setUint32(40, pcm.length * 2, true)
  new Int16Array(buf, 44).set(pcm)
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
