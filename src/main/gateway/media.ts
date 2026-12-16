// 消息渠道的媒体处理：收到的图片 / 语音 / 文件 / 视频存进收件箱并「翻译」成玄枢能理解的文字；
// 要发出去的文件判断类型
import { execFile } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, unlinkSync } from 'fs'
import { tmpdir } from 'os'
import { basename, extname, join } from 'path'
import { promisify } from 'util'
import type { Settings } from '../../shared/types'
import { asr } from '../voice'
import { visionAsk } from '../vision'
import { Hand } from '../sky/hand'
import type { Inbound, InboundMedia, OutFile } from './types'

const run = promisify(execFile)
const MAX_BYTES = 50 * 1024 * 1024
export const INBOX_DIR = '收件箱'

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.heic'])
const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v'])
const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.yaml', '.yml', '.xml', '.html', '.htm', '.log', '.py', '.js', '.ts', '.tsx', '.java', '.go', '.rs', '.c', '.cpp', '.h', '.sh', '.sql', '.ini', '.toml'])
const DOC_EXT = new Set(['.docx', '.doc', '.rtf', '.odt', '.pages', '.wordml'])

/** 根据文件头判断扩展名 */
function sniff(buf: Buffer, fallback: string): string {
  const h = buf.subarray(0, 12)
  if (h[0] === 0xff && h[1] === 0xd8) return '.jpg'
  if (h.subarray(0, 4).toString('hex') === '89504e47') return '.png'
  if (h.subarray(0, 3).toString() === 'GIF') return '.gif'
  if (h.subarray(0, 4).toString() === 'RIFF' && h.subarray(8, 12).toString() === 'WEBP') return '.webp'
  if (h.subarray(0, 4).toString() === '%PDF') return '.pdf'
  if (h.subarray(0, 4).toString() === 'OggS') return '.ogg'
  if (h.subarray(0, 6).toString() === '#!AMR\n') return '.amr'
  if (buf.subarray(0, 10).toString().includes('SILK')) return '.silk'
  if (h.subarray(4, 8).toString() === 'ftyp') return '.mp4'
  if (h.subarray(0, 2).toString() === 'PK') return fallback || '.zip'
  return fallback
}

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp' }

function safe(name: string): string {
  return name.replace(/[\\/:*?"<>|\n\r]+/g, '_').replace(/^\.+/, '').slice(0, 100) || 'file'
}

function fmtSize(n: number): string {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`
}

export interface Prepared {
  /** 交给玄枢的文字（用户原话 + 媒体说明） */
  text: string
  /** 用户发的是语音 */
  voice: boolean
}

export class MediaPipeline {
  constructor(
    private settings: () => Settings,
    private workspace: () => string
  ) {}

  private inbox(): string {
    const d = new Date()
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const dir = join(this.workspace(), INBOX_DIR, day)
    mkdirSync(dir, { recursive: true })
    return dir
  }

  private save(buf: Buffer, kind: InboundMedia['kind'], name?: string): string {
    const dir = this.inbox()
    const t = new Date()
    const stamp = `${String(t.getHours()).padStart(2, '0')}${String(t.getMinutes()).padStart(2, '0')}${String(t.getSeconds()).padStart(2, '0')}`
    const given = name ? safe(name) : ''
    const ext = extname(given).toLowerCase() || sniff(buf, kind === 'image' ? '.jpg' : kind === 'video' ? '.mp4' : kind === 'voice' ? '.audio' : '.bin')
    const base = given ? given.slice(0, given.length - extname(given).length) : { image: '图片', voice: '语音', file: '文件', video: '视频' }[kind]
    let p = join(dir, `${stamp}-${base}${ext}`)
    for (let i = 2; existsSync(p); i++) p = join(dir, `${stamp}-${base}-${i}${ext}`)
    writeFileSync(p, buf)
    return p
  }

  /** 把一条带附件的消息整理成文字 */
  async prepare(m: Inbound): Promise<Prepared> {
    const lines: string[] = []
    let voice = false
    if (m.text.trim()) lines.push(m.text.trim())
    for (const md of m.media ?? []) {
      try {
        lines.push(await this.one(md))
        if (md.kind === 'voice') voice = true
      } catch (e: any) {
        lines.push(`【${{ image: '图片', voice: '语音', file: '文件', video: '视频' }[md.kind]}】${md.name ? md.name + '，' : ''}没能取到内容：${e?.message ?? e}`)
      }
    }
    return { text: lines.join('\n\n').trim(), voice }
  }

  private async download(md: InboundMedia): Promise<Buffer> {
    if (!md.fetch) throw new Error('平台没有提供下载地址')
    const buf = await Promise.race([md.fetch(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('下载超时')), 90_000))])
    if (buf.length > MAX_BYTES) throw new Error(`文件太大（${fmtSize(buf.length)}），超过 50MB`)
    return buf
  }

  private async one(md: InboundMedia): Promise<string> {
    const s = this.settings()
    if (md.kind === 'voice') {
      // 平台已经转好文字的直接用
      if (md.transcript?.trim()) return `【语音】${md.transcript.trim()}`
      const buf = await this.download(md)
      const path = this.save(buf, 'voice', md.name)
      const text = await this.transcribe(s, path)
      return text ? `【语音】${text}` : `【语音】（没能识别出文字，已保存到 ${path}）`
    }
    const buf = await this.download(md)
    const path = this.save(buf, md.kind, md.name)
    const name = basename(path).replace(/^\d{6}-/, '')
    if (md.kind === 'image') {
      const mime = MIME[extname(path).toLowerCase()] ?? 'image/jpeg'
      const desc = await visionAsk(
        s,
        buf,
        '这是用户在聊天里发来的图片。请用中文描述画面内容；如果有文字（截图、文档、表格、聊天记录、票据等），尽量完整、准确地转录出来。不要寒暄。',
        mime
      ).catch((e) => `（识别失败：${e?.message ?? e}）`)
      return `【图片】已保存到 ${path}\n画面内容：${desc.slice(0, 3000)}`
    }
    if (md.kind === 'video') {
      const v = await understandVideo(s, path).catch((e) => `（没能解析视频：${e?.message ?? e}）`)
      return `【视频】${name}（${fmtSize(buf.length)}）已保存到 ${path}\n${v}`
    }
    // 文件
    const doc = await readDocument(s, path).catch(() => ({ text: '', ocr: false }))
    const text = doc.text
    const head = `【文件】${name}（${fmtSize(buf.length)}）已保存到 ${path}${doc.ocr ? '（扫描件，以下文字由视觉模型识别）' : ''}`
    if (!text.trim()) return `${head}\n（无法直接读取文字内容${IMAGE_EXT.has(extname(path).toLowerCase()) ? '' : '，可用 read_file / 编程智能体进一步处理'}）`
    let note = ''
    if (text.length > 6000) {
      const side = path + '.txt'
      writeFileSync(side, text)
      note = `\n（全文较长，已另存纯文字版：${side}，需要时用 read_file 读取）`
    }
    return `${head}\n内容${text.length > 6000 ? '开头' : ''}：\n${text.slice(0, 6000)}${note}`
  }

  private transcribe(s: Settings, path: string): Promise<string> {
    return transcribeFile(s, path)
  }
}

/** 读文件里的文字：纯文本直接读，PDF 用 PDFKit，Word 等用系统自带的 textutil */
export async function extractDocText(path: string): Promise<string> {
  const ext = extname(path).toLowerCase()
  if (TEXT_EXT.has(ext)) return readFileSync(path, 'utf8')
  if (ext === '.pdf') {
    const hand = new Hand()
    try {
      const r = await hand.call<{ text: string }>('pdftext', { path, max: 300000 }, 30000)
      return r.text ?? ''
    } finally {
      hand.stop()
    }
  }
  if (DOC_EXT.has(ext)) {
    const { stdout } = await run('/usr/bin/textutil', ['-convert', 'txt', '-stdout', path], { maxBuffer: 20 * 1024 * 1024 })
    return stdout
  }
  return ''
}

/** 语音转文字：Ogg/AMR/MP3/WAV/视频音轨先用系统自带的 afconvert 转成 16k WAV，再交给百炼识别。过长的只识别开头 maxSec 秒 */
export async function transcribeFile(s: Settings, path: string, maxSec = 180): Promise<string> {
  if (extname(path).toLowerCase() === '.silk') return ''
  const wav = join(tmpdir(), `xs-voice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.wav`)
  try {
    await run('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', path, wav], { timeout: 60_000 })
    const pcm = wavPcm(readFileSync(wav))
    if (pcm.length < 3200) return ''
    const cut = pcm.subarray(0, Math.min(pcm.length, maxSec * 32000))
    const text = await asr(s, pcmToWav(cut).toString('base64'), 16000)
    return text && cut.length < pcm.length ? `${text}（音频较长，只识别了前 ${maxSec} 秒）` : text
  } finally {
    try {
      unlinkSync(wav)
    } catch {
      /* 忽略 */
    }
  }
}

/** 取出 WAV 的 data 块（afconvert 输出可能带 FLLR 等额外块） */
function wavPcm(buf: Buffer): Buffer {
  let off = 12
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    const size = buf.readUInt32LE(off + 4)
    if (id === 'data') return buf.subarray(off + 8, Math.min(buf.length, off + 8 + size))
    off += 8 + size + (size % 2)
  }
  return Buffer.alloc(0)
}

function pcmToWav(pcm: Buffer, rate = 16000): Buffer {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + pcm.length, 4)
  h.write('WAVEfmt ', 8)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20)
  h.writeUInt16LE(1, 22)
  h.writeUInt32LE(rate, 24)
  h.writeUInt32LE(rate * 2, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36)
  h.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([h, pcm])
}

/** 读文档文字；PDF 没有文字层（扫描件）时逐页渲染成图片交给视觉模型识别 */
export async function readDocument(s: Settings, path: string): Promise<{ text: string; ocr: boolean }> {
  const text = await extractDocText(path).catch(() => '')
  if (extname(path).toLowerCase() === '.pdf' && text.replace(/\s/g, '').length < 30) {
    const o = await pdfOcr(s, path)
    if (o.trim()) return { text: o, ocr: true }
  }
  return { text, ocr: false }
}

export async function pdfOcr(s: Settings, path: string, maxPages = 8): Promise<string> {
  const out = mkdtempSync(join(tmpdir(), 'xs-pdf-'))
  const hand = new Hand()
  try {
    const r = await hand.call<{ files: string[]; pages: number }>('pdfrender', { path, out, pages: maxPages, width: 1400 }, 60_000)
    const pages = await Promise.all(
      r.files.map((f, i) =>
        visionAsk(
          s,
          readFileSync(f),
          '这是一份扫描文档的一页。请完整、准确地转录页面上的所有文字，保持原有段落顺序；表格逐行写成「列名：值」；印章、手写、看不清的地方用方括号注明。只输出转录内容，不要解释。'
        )
          .then((t) => `—— 第 ${i + 1} 页 ——\n${t}`)
          .catch((e) => `—— 第 ${i + 1} 页 ——\n（识别失败：${e?.message ?? e}）`)
      )
    )
    return pages.join('\n\n') + (r.pages > r.files.length ? `\n\n（共 ${r.pages} 页，只识别了前 ${r.files.length} 页）` : '')
  } finally {
    hand.stop()
    rmSync(out, { recursive: true, force: true })
  }
}

/** 看视频：均匀抽 8 帧交给视觉模型，再识别音轨里的话 */
export async function understandVideo(s: Settings, path: string): Promise<string> {
  const out = mkdtempSync(join(tmpdir(), 'xs-video-'))
  const hand = new Hand()
  try {
    const r = await hand.call<{ files: string[]; times: number[]; duration: number; audio: boolean }>('videoframes', { path, out, count: 8, max: 768 }, 90_000)
    const dur = Math.round(r.duration)
    const [scene, speech] = await Promise.all([
      r.files.length
        ? visionAsk(
            s,
            r.files.map((f) => readFileSync(f)),
            `这是一段 ${dur} 秒的视频按时间顺序均匀抽取的 ${r.files.length} 帧（约在第 ${r.times.map((t) => Math.round(t)).join('、')} 秒）。请用中文说明视频里发生了什么：场景、人物、动作、变化过程；画面上有文字（字幕、PPT、屏幕内容）的请转录出来。不要寒暄。`
          ).catch((e) => `（画面识别失败：${e?.message ?? e}）`)
        : Promise.resolve('（没能抽取画面）'),
      r.audio ? transcribeFile(s, path).catch(() => '') : Promise.resolve('')
    ])
    return `时长 ${dur >= 60 ? `${Math.floor(dur / 60)} 分 ${dur % 60} 秒` : `${dur} 秒`}\n画面：${scene.slice(0, 3000)}${speech.trim() ? `\n声音 / 对白：${speech.trim().slice(0, 3000)}` : r.audio ? '\n声音：没有识别到说话' : '\n（没有音轨）'}`
  } finally {
    hand.stop()
    rmSync(out, { recursive: true, force: true })
  }
}

/** PDF / Word 等需要专门抽取文字的文档 */
export function isRichDoc(path: string): boolean {
  const ext = extname(path).toLowerCase()
  return ext === '.pdf' || DOC_EXT.has(ext)
}

/** 要发出去的文件：判断类型、检查大小 */
export function outFile(path: string): OutFile {
  if (!existsSync(path)) throw new Error(`文件不存在：${path}`)
  const st = statSync(path)
  if (!st.isFile()) throw new Error(`不是文件：${path}`)
  if (st.size > 30 * 1024 * 1024) throw new Error(`文件太大（${fmtSize(st.size)}），聊天软件一般只收 30MB 以内`)
  const ext = extname(path).toLowerCase()
  const kind = IMAGE_EXT.has(ext) && ext !== '.heic' ? 'image' : VIDEO_EXT.has(ext) ? 'video' : 'file'
  return { path, kind, name: basename(path), size: st.size }
}

/** 子智能体的交付物里，哪些值得发回聊天（报告、表格、图片…，不发源代码） */
const DELIVERABLE = new Set(['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.pptx', '.ppt', '.csv', '.md', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.zip', '.mp4', '.mov', '.mp3', '.wav', '.html', '.txt', '.key', '.numbers', '.pages'])
export function isDeliverable(path: string): boolean {
  return DELIVERABLE.has(extname(path).toLowerCase())
}
