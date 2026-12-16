// Sky 叠加层的声音：麦克风 → 16kHz PCM 推给主进程；模型的 24kHz PCM 无缝播放

export class SkyAudio {
  /** 0~1：麦克风电平 */
  micLevel = 0
  /** 0~1：播放电平 */
  outLevel = 0

  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private proc: ScriptProcessorNode | null = null
  private analyser: AnalyserNode | null = null
  private out: GainNode | null = null
  private playAt = 0
  private sources = new Set<AudioBufferSourceNode>()
  private pending: Int16Array[] = []
  private pendingLen = 0
  private levelBuf = new Uint8Array(256)

  constructor(private sendMic: (pcm: Uint8Array) => void) {}

  get playing(): boolean {
    return !!this.ctx && this.playAt > this.ctx.currentTime + 0.02
  }

  async start(): Promise<void> {
    if (this.ctx) return
    this.ctx = new AudioContext()
    this.out = this.ctx.createGain()
    this.analyser = this.ctx.createAnalyser()
    this.analyser.fftSize = 256
    this.out.connect(this.analyser)
    this.analyser.connect(this.ctx.destination)
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
      })
    } catch (e) {
      console.warn('[sky] 麦克风不可用', e)
      return
    }
    const src = this.ctx.createMediaStreamSource(this.stream)
    this.proc = this.ctx.createScriptProcessor(2048, 1, 1)
    const mute = this.ctx.createGain()
    mute.gain.value = 0
    src.connect(this.proc)
    this.proc.connect(mute)
    mute.connect(this.ctx.destination)
    this.proc.onaudioprocess = (e) => this.capture(e.inputBuffer.getChannelData(0))
  }

  stop(): void {
    this.flush()
    this.proc?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.ctx = null
  }

  private capture(input: Float32Array): void {
    const ctx = this.ctx!
    let sum = 0
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i]
    const rms = Math.sqrt(sum / input.length)
    const target = Math.min(1, Math.pow(rms * 9, 0.8))
    this.micLevel += (target - this.micLevel) * (target > this.micLevel ? 0.5 : 0.15)

    // 自己在说话时，扬声器的回声会被麦克风收进去：只有明显更大声的插话才放行（用于打断）
    const gate = this.playing && rms < 0.05
    const ratio = ctx.sampleRate / 16000
    const n = Math.floor(input.length / ratio)
    const pcm = new Int16Array(n)
    if (!gate) {
      for (let i = 0; i < n; i++) {
        const a = Math.floor(i * ratio)
        const b = Math.min(input.length, Math.floor((i + 1) * ratio))
        let acc = 0
        for (let j = a; j < b; j++) acc += input[j]
        const s = Math.max(-1, Math.min(1, acc / Math.max(1, b - a)))
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff
      }
    }
    this.pending.push(pcm)
    this.pendingLen += n
    // 约 100ms 一包
    if (this.pendingLen >= 1600) {
      const all = new Int16Array(this.pendingLen)
      let off = 0
      for (const p of this.pending) {
        all.set(p, off)
        off += p.length
      }
      this.pending = []
      this.pendingLen = 0
      this.sendMic(new Uint8Array(all.buffer))
    }
  }

  /** 播放一段 24kHz 16bit PCM */
  play(bytes: Uint8Array): void {
    const ctx = this.ctx
    if (!ctx || !this.out) return
    const n = bytes.length >> 1
    if (!n) return
    const v = new DataView(bytes.buffer, bytes.byteOffset, n * 2)
    const f = new Float32Array(n)
    for (let i = 0; i < n; i++) f[i] = v.getInt16(i * 2, true) / 32768
    const buf = ctx.createBuffer(1, n, 24000)
    buf.copyToChannel(f, 0)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(this.out)
    const at = Math.max(ctx.currentTime + 0.03, this.playAt)
    src.start(at)
    this.playAt = at + buf.duration
    this.sources.add(src)
    src.onended = () => this.sources.delete(src)
  }

  /** 被打断：立刻停掉所有排队的声音 */
  flush(): void {
    for (const s of this.sources) {
      try {
        s.stop()
      } catch {
        /* 已停止 */
      }
    }
    this.sources.clear()
    this.playAt = 0
  }

  tick(): void {
    if (!this.analyser) return
    this.analyser.getByteTimeDomainData(this.levelBuf)
    let sum = 0
    for (const b of this.levelBuf) sum += ((b - 128) / 128) ** 2
    const rms = Math.sqrt(sum / this.levelBuf.length)
    const target = Math.min(1, rms * 5)
    this.outLevel += (target - this.outLevel) * (target > this.outLevel ? 0.5 : 0.12)
  }
}
