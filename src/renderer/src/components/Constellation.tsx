// 浑天仪 · 子智能体动态：每位子智能体沿着自己的轨道运行，工作时向中枢输送光点
import { useEffect, useRef } from 'react'
import type { SubAgent } from '../../../shared/types'
import { colorOf } from '../../../shared/palette'

type RGB = [number, number, number]
const toRGB = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const rgba = (c: RGB, a: number): string => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a))})`

interface Body {
  id: string
  angle: number
  speed: number
  glow: number
  pulse: number
}
interface Spark {
  from: string
  born: number
  life: number
  color: RGB
  curve: number
}

const SPEED: Record<string, number> = { working: 0.55, thinking: 0.32, idle: 0.08, done: 0.06, error: 0, stopped: 0 }

export function Constellation({ agents }: { agents: SubAgent[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const agentsRef = useRef(agents)
  agentsRef.current = agents

  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    let w = 0
    let h = 0
    let raf = 0
    const resize = (): void => {
      const r = canvas.getBoundingClientRect()
      w = r.width
      h = r.height
      canvas.width = w * dpr
      canvas.height = h * dpr
    }
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    resize()

    const bodies = new Map<string, Body>()
    const sparks: Spark[] = []
    let last = performance.now()
    const TILT = 0.38

    const frame = (now: number): void => {
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const t = now / 1000
      const list = agentsRef.current.slice(-8)
      const cx = w / 2
      const cy = h / 2 + 4
      const maxR = Math.min(w * 0.46, (h / TILT) * 0.44)
      const minR = Math.max(34, maxR * 0.3)
      const n = Math.max(list.length, 3)
      const radiusOf = (i: number): number => minR + ((maxR - minR) * (i + 0.5)) / n

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)

      // 轨道
      for (let i = 0; i < n; i++) {
        const r = radiusOf(i)
        const a = list[i]
        const col = a ? toRGB(colorOf(a.color).hex) : ([255, 255, 255] as RGB)
        const active = a && (a.status === 'working' || a.status === 'thinking')
        ctx.beginPath()
        ctx.ellipse(cx, cy, r, r * TILT, 0, 0, Math.PI * 2)
        ctx.strokeStyle = a ? rgba(col, active ? 0.16 : 0.09) : 'rgba(255,255,255,0.05)'
        ctx.lineWidth = 0.7
        ctx.setLineDash(a?.status === 'done' ? [] : [1.5, 4])
        ctx.stroke()
      }
      ctx.setLineDash([])

      // 运行
      const pos = new Map<string, { x: number; y: number; z: number; col: RGB; a: SubAgent; b: Body; r: number }>()
      list.forEach((a, i) => {
        let b = bodies.get(a.id)
        if (!b) {
          b = { id: a.id, angle: Math.random() * Math.PI * 2, speed: 0, glow: 0, pulse: Math.random() * 6 }
          bodies.set(a.id, b)
        }
        const target = SPEED[a.status] ?? 0.1
        b.speed += (target - b.speed) * 0.03
        const r = radiusOf(i)
        b.angle += (b.speed * dt * 70) / r
        const active = a.status === 'working' || a.status === 'thinking'
        b.glow += ((active ? 1 : a.status === 'done' ? 0.55 : 0.3) - b.glow) * 0.05
        const x = cx + Math.cos(b.angle) * r
        const y = cy + Math.sin(b.angle) * r * TILT
        pos.set(a.id, { x, y, z: Math.sin(b.angle), col: toRGB(colorOf(a.color).hex), a, b, r })

        if (a.status === 'working' && Math.random() < dt * 3.2) {
          sparks.push({ from: a.id, born: now, life: 1100 + Math.random() * 700, color: toRGB(colorOf(a.color).hex), curve: (Math.random() - 0.5) * 0.8 })
        }
      })

      const drawBody = (p: { x: number; y: number; z: number; col: RGB; a: SubAgent; b: Body; r: number }): void => {
        const depth = 0.55 + 0.45 * ((p.z + 1) / 2)
        // 拖尾
        const steps = 26
        for (let k = steps; k > 0; k--) {
          const ang = p.b.angle - (k / steps) * Math.min(1.3, 0.25 + p.b.speed * 2)
          const x = cx + Math.cos(ang) * p.r
          const y = cy + Math.sin(ang) * p.r * TILT
          ctx.fillStyle = rgba(p.col, (1 - k / steps) * 0.35 * p.b.glow * depth)
          ctx.beginPath()
          ctx.arc(x, y, 1.1 * (1 - k / steps) + 0.3, 0, Math.PI * 2)
          ctx.fill()
        }
        // 光晕
        const thinking = p.a.status === 'thinking'
        const pulse = thinking ? 0.5 + 0.5 * Math.sin(t * 4 + p.b.pulse) : 0.8
        const gr = 16 * p.b.glow * (0.8 + pulse * 0.4)
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, gr)
        g.addColorStop(0, rgba(p.col, 0.55 * p.b.glow * depth))
        g.addColorStop(1, rgba(p.col, 0))
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(p.x, p.y, gr, 0, Math.PI * 2)
        ctx.fill()
        if (thinking) {
          ctx.strokeStyle = rgba(p.col, 0.5 * (1 - pulse) * depth)
          ctx.lineWidth = 0.8
          ctx.beginPath()
          ctx.arc(p.x, p.y, 5 + pulse * 9, 0, Math.PI * 2)
          ctx.stroke()
        }
        // 星体
        ctx.fillStyle = p.a.status === 'error' ? 'rgba(219,90,107,0.9)' : rgba(p.col, 0.95 * depth)
        ctx.shadowColor = rgba(p.col, 1)
        ctx.shadowBlur = 10 * p.b.glow
        ctx.beginPath()
        ctx.arc(p.x, p.y, 2.6 + p.b.glow * 0.9, 0, Math.PI * 2)
        ctx.fill()
        ctx.shadowBlur = 0
        // 名字
        ctx.font = '500 10.5px "PingFang SC", -apple-system, sans-serif'
        ctx.fillStyle = `rgba(236,236,236,${0.3 + 0.45 * depth * p.b.glow})`
        ctx.textAlign = 'left'
        ctx.fillText(p.a.name, p.x + 8, p.y - 7)
      }

      // 背面的星体
      for (const p of pos.values()) if (p.z < 0) drawBody(p)

      // 输送光点
      ctx.globalCompositeOperation = 'lighter'
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i]
        const p = pos.get(s.from)
        const k = (now - s.born) / s.life
        if (!p || k >= 1) {
          sparks.splice(i, 1)
          continue
        }
        const e = k * k * (3 - 2 * k)
        const mx = (p.x + cx) / 2 + (p.y - cy) * s.curve
        const my = (p.y + cy) / 2 - (p.x - cx) * s.curve * 0.4
        const x = (1 - e) * (1 - e) * p.x + 2 * (1 - e) * e * mx + e * e * cx
        const y = (1 - e) * (1 - e) * p.y + 2 * (1 - e) * e * my + e * e * cy
        const a = Math.sin(k * Math.PI)
        const g = ctx.createRadialGradient(x, y, 0, x, y, 6)
        g.addColorStop(0, rgba(s.color, 0.85 * a))
        g.addColorStop(1, rgba(s.color, 0))
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(x, y, 6, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalCompositeOperation = 'source-over'

      // 中枢
      const activeCount = list.filter((a) => a.status === 'working' || a.status === 'thinking').length
      const breath = 0.5 + 0.5 * Math.sin(t * 1.4)
      const cr = 22 + activeCount * 3 + breath * 3
      let g = ctx.createRadialGradient(cx, cy, 0, cx, cy, cr)
      g.addColorStop(0, 'rgba(255,255,255,0.5)')
      g.addColorStop(0.25, 'rgba(214,236,240,0.14)')
      g.addColorStop(1, 'rgba(214,236,240,0)')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(cx, cy, cr, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#fff'
      ctx.shadowColor = 'rgba(255,255,255,0.9)'
      ctx.shadowBlur = 14
      ctx.beginPath()
      ctx.arc(cx, cy, 2.6 + breath * 0.6, 0, Math.PI * 2)
      ctx.fill()
      ctx.shadowBlur = 0
      // 中枢的子午环
      ctx.strokeStyle = 'rgba(255,255,255,0.08)'
      ctx.lineWidth = 0.6
      ctx.beginPath()
      ctx.ellipse(cx, cy, 11, 11 * 0.95, t * 0.2, 0, Math.PI * 2)
      ctx.stroke()

      // 正面的星体
      for (const p of pos.values()) if (p.z >= 0) drawBody(p)

      for (const id of bodies.keys()) if (!pos.has(id)) bodies.delete(id)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])

  return <canvas ref={ref} className="constellation" />
}
