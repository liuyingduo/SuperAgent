import { useEffect, useRef } from 'react'

export type OrbState = 'idle' | 'listening' | 'hearing' | 'thinking' | 'speaking'

type RGB = [number, number, number]
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]

// 每种状态的气韵：主色（光晕）与三道内辉
const MOODS: Record<OrbState, { tint: RGB; aura: RGB[]; energy: number }> = {
  idle: { tint: hex('#B8C6D8'), aura: [hex('#8BA3C7'), hex('#3DE1AD'), hex('#D9A6C8')], energy: 0.06 },
  listening: { tint: hex('#3DE1AD'), aura: [hex('#3DE1AD'), hex('#5AA4AE'), hex('#D6ECF0')], energy: 0.1 },
  hearing: { tint: hex('#3DE1AD'), aura: [hex('#3DE1AD'), hex('#5AA4AE'), hex('#E9F1F6')], energy: 0.16 },
  thinking: { tint: hex('#8BA3C7'), aura: [hex('#8BA3C7'), hex('#D9A6C8'), hex('#CCA4E3')], energy: 0.3 },
  speaking: { tint: hex('#D98A3D'), aura: [hex('#D98A3D'), hex('#D9A6C8'), hex('#FFE3B8')], energy: 0.14 }
}

interface Ripple {
  born: number
  life: number
  strength: number
  inward: boolean
  seed: number
}

const lerp = (a: number, b: number, k: number): number => a + (b - a) * k
const mix = (a: RGB, b: RGB, k: number): RGB => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)]
const rgba = (c: RGB, a: number): string => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a))})`
const easeOut = (p: number): number => 1 - Math.pow(1 - p, 3)

export function Orb({ state, level, onClick }: { state: OrbState; level: () => number; onClick?: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const stateRef = useRef(state)
  stateRef.current = state
  const levelRef = useRef(level)
  levelRef.current = level

  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    let raf = 0
    let w = 0
    let h = 0
    const dpr = Math.min(2, window.devicePixelRatio || 1)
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

    const m0 = MOODS[stateRef.current]
    let tint: RGB = [...m0.tint]
    let aura: RGB[] = m0.aura.map((c) => [...c] as RGB)
    let energy = m0.energy
    let lvl = 0
    let lvlSlow = 0
    let lastRipple = 0
    const ripples: Ripple[] = []

    const curve = (cx: number, cy: number, r: number, amp: number, t: number, seed: number): void => {
      const N = 120
      const pts: [number, number][] = []
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2
        const d =
          Math.sin(a * 2 + t * 0.9 + seed) * 0.5 +
          Math.sin(a * 3 - t * 1.3 + seed * 1.7) * 0.32 +
          Math.sin(a * 5 + t * 0.7 + seed * 2.3) * 0.18
        const rr = r + d * amp
        pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr])
      }
      ctx.beginPath()
      const mid = (p: [number, number], q: [number, number]): [number, number] => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
      let m = mid(pts[N - 1], pts[0])
      ctx.moveTo(m[0], m[1])
      for (let i = 0; i < N; i++) {
        const p = pts[i]
        m = mid(p, pts[(i + 1) % N])
        ctx.quadraticCurveTo(p[0], p[1], m[0], m[1])
      }
      ctx.closePath()
    }

    const frame = (now: number): void => {
      raf = requestAnimationFrame(frame)
      const t = now / 1000
      const st = stateRef.current
      const mood = MOODS[st]
      tint = mix(tint, mood.tint, 0.04)
      aura = aura.map((c, i) => mix(c, mood.aura[i], 0.04))

      const raw = st === 'hearing' || st === 'listening' || st === 'speaking' ? levelRef.current() : 0
      lvl = lerp(lvl, raw, raw > lvl ? 0.45 : 0.12)
      lvlSlow = lerp(lvlSlow, lvl, 0.05)
      const breath = 0.5 + 0.5 * Math.sin(t * 1.1)
      const think = st === 'thinking' ? 0.5 + 0.5 * Math.sin(t * 3.2) : 0
      energy = lerp(energy, mood.energy + lvl * 0.9 + think * 0.12, 0.08)

      // 涟漪的诞生
      const gap = now - lastRipple
      if (st === 'idle' && gap > 3200) {
        ripples.push({ born: now, life: 4200, strength: 0.55, inward: false, seed: Math.random() * 10 })
        lastRipple = now
      } else if (st === 'listening' && gap > 2400) {
        ripples.push({ born: now, life: 3600, strength: 0.6, inward: false, seed: Math.random() * 10 })
        lastRipple = now
      } else if (st === 'thinking' && gap > 900) {
        ripples.push({ born: now, life: 2200, strength: 0.7, inward: true, seed: Math.random() * 10 })
        lastRipple = now
      } else if ((st === 'speaking' || st === 'hearing') && gap > 260 && lvl > 0.12 && lvl > lvlSlow * 1.08) {
        ripples.push({ born: now, life: 2600, strength: Math.min(1, 0.35 + lvl), inward: false, seed: Math.random() * 10 })
        lastRipple = now
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const cx = w / 2
      const cy = h / 2
      const R = Math.min(w, h) * 0.205 * (1 + energy * 0.1 + breath * 0.012)

      // 1 · 环境光晕
      ctx.globalCompositeOperation = 'source-over'
      let g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 3.4)
      g.addColorStop(0, rgba(tint, 0.13 + energy * 0.18))
      g.addColorStop(0.35, rgba(tint, 0.05 + energy * 0.06))
      g.addColorStop(1, rgba(tint, 0))
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)

      // 2 · 放射音波（圆融的涟漪）
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i]
        const p = (now - rp.born) / rp.life
        if (p >= 1) {
          ripples.splice(i, 1)
          continue
        }
        const e = easeOut(p)
        const rad = rp.inward ? R * lerp(2.5, 1.02, e) : R * lerp(1.0, 2.9, e)
        const alpha = rp.inward ? Math.sin(p * Math.PI) * 0.32 * rp.strength : Math.pow(1 - p, 1.8) * 0.42 * rp.strength
        curve(cx, cy, rad, R * 0.035 * (1 - p) * (0.6 + energy * 2), t * 0.8, rp.seed)
        ctx.lineWidth = lerp(1.6, 0.6, p)
        ctx.strokeStyle = rgba(mix([255, 255, 255], tint, 0.45), alpha)
        ctx.shadowColor = rgba(tint, alpha)
        ctx.shadowBlur = 14
        ctx.stroke()
      }
      ctx.shadowBlur = 0

      // 3 · 内辉（三色气流，叠加混合）
      ctx.globalCompositeOperation = 'lighter'
      for (let i = 0; i < 3; i++) {
        const a = t * (0.35 + i * 0.12) * (i % 2 ? -1 : 1) + i * 2.1
        const off = R * (0.22 + energy * 0.25)
        const x = cx + Math.cos(a) * off
        const y = cy + Math.sin(a * 1.3) * off
        const rr = R * (0.95 + 0.1 * Math.sin(t * 0.8 + i))
        g = ctx.createRadialGradient(x, y, 0, x, y, rr)
        g.addColorStop(0, rgba(aura[i], 0.26 + energy * 0.4))
        g.addColorStop(0.55, rgba(aura[i], 0.08 + energy * 0.08))
        g.addColorStop(1, rgba(aura[i], 0))
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(x, y, rr, 0, Math.PI * 2)
        ctx.fill()
      }

      // 4 · 流转的轮廓（几道柔和形变的圆）
      ctx.globalCompositeOperation = 'source-over'
      for (let i = 0; i < 4; i++) {
        const rr = R * (0.94 + i * 0.055)
        const amp = R * (0.015 + energy * 0.16) * (1 - i * 0.16)
        curve(cx, cy, rr, amp, t * (0.9 + i * 0.25) + (st === 'thinking' ? t * 1.5 : 0), i * 1.9)
        const a = (0.34 - i * 0.07) * (0.8 + energy * 1.2)
        ctx.lineWidth = i === 0 ? 1.1 : 0.7
        ctx.strokeStyle = rgba(mix([255, 255, 255], aura[i % 3], 0.25 + i * 0.12), a)
        ctx.shadowColor = rgba(aura[i % 3], 0.8)
        ctx.shadowBlur = i === 0 ? 22 : 10
        ctx.stroke()
      }
      ctx.shadowBlur = 0

      // 5 · 光核与原点
      g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.92)
      g.addColorStop(0, 'rgba(255,255,255,0.92)')
      g.addColorStop(0.05, 'rgba(255,255,255,0.55)')
      g.addColorStop(0.22, rgba(mix([255, 255, 255], tint, 0.5), 0.16 + energy * 0.2))
      g.addColorStop(0.6, rgba(tint, 0.05))
      g.addColorStop(1, rgba(tint, 0))
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(cx, cy, R * 0.92, 0, Math.PI * 2)
      ctx.fill()

      const dot = 3.2 + energy * 3 + breath * 0.6
      ctx.shadowColor = 'rgba(255,255,255,0.95)'
      ctx.shadowBlur = 24
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(cx, cy, dot, 0, Math.PI * 2)
      ctx.fill()
      ctx.shadowBlur = 0
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])

  return <canvas ref={ref} className="orb-canvas" onClick={onClick} />
}
