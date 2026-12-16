import { createRoot } from 'react-dom/client'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { api, isMock } from '../api'
import type { SkyPhase, SkyRect, SkyScreen, SkyState } from '../../../shared/types'
import { SkyAudio } from './audio'
import './overlay.css'

/** 每个阶段一种中国传统色 */
const TONE: Record<SkyPhase, string> = {
  off: '#5AA4AE',
  connecting: '#D98A3D', // 琥珀
  listening: '#5AA4AE', // 天水碧
  hearing: '#3DE1AD', // 翡翠
  thinking: '#CCA4E3', // 丁香
  acting: '#FFB61E', // 藤黄
  speaking: '#8BA3C7', // 东方既白
  countdown: '#DB5A6B', // 海棠红
  paused: '#8BA3C7',
  error: '#DB5A6B'
}

const HINT: Record<SkyPhase, string> = {
  off: '',
  connecting: '正在接通…',
  listening: '在听，说吧',
  hearing: '在听…',
  thinking: '想一下…',
  acting: '正在操作',
  speaking: '',
  countdown: '',
  paused: '已停下',
  error: '出错了'
}

const audio = new SkyAudio((pcm) => api.skyMic(pcm))

function Overlay(): ReactElement {
  const [s, setS] = useState<SkyState>({ phase: 'connecting' })
  const [geo, setGeo] = useState<SkyScreen | null>(null)
  const [hover, setHover] = useState(false)
  const [recent, setRecent] = useState(0)
  const [, force] = useState(0)

  useEffect(() => {
    void api.skyScreen().then(setGeo)
    const offs = [
      api.onSkyState((st) => {
        setS(st)
        setRecent(Date.now())
      }),
      api.onSkyAudio((pcm) => audio.play(pcm)),
      api.onSkyFlush(() => audio.flush())
    ]
    if (!isMock) void audio.start()
    return () => {
      offs.forEach((f) => f())
      audio.stop()
    }
  }, [])

  // 文字出现后保持展开几秒，然后收回成刘海
  useEffect(() => {
    const t = setTimeout(() => force((n) => n + 1), 6500)
    return () => clearTimeout(t)
  }, [recent])

  const hasText = !!(s.user || s.reply || s.action || s.error)
  const sticky = s.phase === 'countdown' || s.phase === 'error' || s.phase === 'paused' || s.phase === 'acting' || s.phase === 'speaking' || s.phase === 'hearing'
  const open = hover || (hasText && (sticky || Date.now() - recent < 6000))

  const notchW = geo?.notch.width || 0
  const barH = geo?.notch.height || 0
  const hasNotch = notchW > 0 && barH > 0
  const tone = TONE[s.phase]

  return (
    <div className={`sky phase-${s.phase}`} style={{ ['--tone' as string]: tone }}>
      <EdgeGlow phase={s.phase} />
      <Highlight state={s} />
      <Island
        state={s}
        open={open}
        hasNotch={hasNotch}
        notchW={hasNotch ? notchW : 132}
        barH={hasNotch ? barH : 34}
        onHover={(v) => {
          setHover(v)
          api.skyHover(v)
        }}
      />
    </div>
  )
}

// ───────── 刘海岛 ─────────
function Island(props: { state: SkyState; open: boolean; hasNotch: boolean; notchW: number; barH: number; onHover: (v: boolean) => void }): ReactElement {
  const { state: s, open, hasNotch, notchW, barH } = props
  const bodyRef = useRef<HTMLDivElement>(null)
  const [bodyH, setBodyH] = useState(0)
  const wing = 76
  const width = open ? Math.max(notchW + wing * 2, 540) : notchW + wing * 2

  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setBodyH(el.scrollHeight))
    ro.observe(el)
    setBodyH(el.scrollHeight)
    return () => ro.disconnect()
  }, [])

  const height = open ? barH + bodyH : barH
  const hint = HINT[s.phase]

  return (
    <div
      className={`island ${open ? 'open' : ''} ${hasNotch ? 'notched' : 'floating'}`}
      style={{ width, height, ['--bar' as string]: `${barH}px` }}
      onMouseEnter={() => props.onHover(true)}
      onMouseLeave={() => props.onHover(false)}
    >
      {hasNotch && (
        <>
          <i className="ear l" />
          <i className="ear r" />
        </>
      )}
      <div className="bar" style={{ height: barH }}>
        <div className="wing left">
          <Orb phase={s.phase} />
          {open && <span className="brand">Sky</span>}
        </div>
        <div className="gap" style={{ width: hasNotch ? notchW : 8 }} />
        <div className="wing right">{s.phase === 'countdown' && s.countdown ? <CountRing cd={s.countdown} /> : <Wave phase={s.phase} />}</div>
      </div>
      <div className="body" ref={bodyRef}>
        {s.user ? <div className="user">“{s.user}”</div> : null}
        {s.phase === 'countdown' && s.countdown ? (
          <div className="cd">
            <div className="cd-text">
              <b>即将{s.countdown.label}</b>
              <span>动一下鼠标、按 Esc 或说「停」即可取消</span>
            </div>
            <button className="cd-cancel" onClick={() => api.skyCancel()}>
              取消
            </button>
          </div>
        ) : s.action && (s.phase === 'acting' || s.phase === 'paused') ? (
          <div className="action">
            <span className="spark" />
            {s.action}
          </div>
        ) : null}
        {s.reply ? <div className="reply">{s.reply}</div> : null}
        {s.error ? <div className="err">{s.error}</div> : null}
        <div className="foot">
          <span>{hint || (s.model ? s.model : '')}</span>
          <span className="keys">动鼠标即接管 · ⌃⌥空格 退出</span>
          <button className="exit" title="退出 Sky" onClick={() => void api.skyStop()}>
            ✕
          </button>
        </div>
      </div>
    </div>
  )
}

function Orb({ phase }: { phase: SkyPhase }): ReactElement {
  return (
    <span className={`orb o-${phase}`}>
      <i />
    </span>
  )
}

/** 右翼的声波：听的时候跟着麦克风，说的时候跟着自己的声音 */
function Wave({ phase }: { phase: SkyPhase }): ReactElement {
  const bars = useRef<(HTMLElement | null)[]>([])
  useEffect(() => {
    let raf = 0
    const t0 = performance.now()
    const loop = (): void => {
      audio.tick()
      const t = (performance.now() - t0) / 1000
      const lv = phase === 'speaking' ? audio.outLevel : phase === 'hearing' || phase === 'listening' ? audio.micLevel : 0
      bars.current.forEach((el, i) => {
        if (!el) return
        let h: number
        if (phase === 'thinking' || phase === 'connecting') h = 0.25 + 0.55 * Math.max(0, Math.sin(t * 6 - i * 0.7))
        else if (phase === 'acting') h = 0.3 + 0.5 * Math.abs(Math.sin(t * 9 + i * 1.3))
        else if (phase === 'paused' || phase === 'error') h = 0.18
        else h = 0.16 + Math.min(1, lv * (0.7 + 0.5 * Math.sin(t * 13 + i * 2.1)) * 1.6) * 0.84 + (phase === 'listening' ? 0.06 * Math.sin(t * 2 + i) : 0)
        el.style.transform = `scaleY(${Math.max(0.12, Math.min(1, h)).toFixed(3)})`
      })
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [phase])
  return (
    <span className="wave">
      {[0, 1, 2, 3, 4].map((i) => (
        <i key={i} ref={(el) => {
            bars.current[i] = el
          }} />
      ))}
    </span>
  )
}

function CountRing({ cd }: { cd: { ms: number; until: number } }): ReactElement {
  const [left, setLeft] = useState(Math.ceil((cd.until - Date.now()) / 1000))
  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, Math.ceil((cd.until - Date.now()) / 1000))), 100)
    return () => clearInterval(t)
  }, [cd.until])
  const r = 9
  const c = 2 * Math.PI * r
  return (
    <span className="ring">
      <svg viewBox="0 0 24 24">
        <circle cx="12" cy="12" r={r} className="track" />
        <circle
          cx="12"
          cy="12"
          r={r}
          className="prog"
          style={{ strokeDasharray: c, animationDuration: `${Math.max(0, cd.until - Date.now())}ms`, ['--c' as string]: `${c}` }}
          key={cd.until}
        />
      </svg>
      <b>{left}</b>
    </span>
  )
}

// ───────── 屏幕边缘的流光 ─────────
function EdgeGlow({ phase }: { phase: SkyPhase }): ReactElement {
  return (
    <>
      <div className={`edge e-${phase}`} />
      <div className={`edge-soft e-${phase}`} />
    </>
  )
}

// ───────── 动作落点：光圈框住目标，彗星从上一个落点飞过来 ─────────
function Highlight({ state }: { state: SkyState }): ReactElement | null {
  const [shown, setShown] = useState<{ rect: SkyRect; key: number; from: { x: number; y: number } | null; danger: boolean } | null>(null)
  const lastCenter = useRef<{ x: number; y: number } | null>(null)
  const key = useMemo(() => (state.rect ? `${state.rect.x},${state.rect.y},${state.rect.w},${state.rect.h},${state.action}` : ''), [state.rect, state.action])

  useEffect(() => {
    if (!state.rect || (state.phase !== 'acting' && state.phase !== 'countdown')) return
    const r = state.rect
    const center = { x: r.x + r.w / 2, y: r.y + r.h / 2 }
    setShown({ rect: r, key: Date.now(), from: lastCenter.current, danger: state.phase === 'countdown' })
    lastCenter.current = center
    if (state.phase === 'countdown') return
    const t = setTimeout(() => setShown(null), 1800)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, state.phase])

  if (!shown) return null
  const { rect: r } = shown
  const pad = 5
  const cx = r.x + r.w / 2
  const cy = r.y + r.h / 2
  return (
    <div key={shown.key} className={`hl ${shown.danger ? 'danger' : ''}`}>
      <div className="hl-box" style={{ left: r.x - pad, top: r.y - pad, width: r.w + pad * 2, height: r.h + pad * 2 }} />
      <div className="hl-ripple" style={{ left: cx, top: cy }} />
      <div
        className="hl-comet"
        style={{
          left: cx,
          top: cy,
          ['--dx' as string]: `${shown.from ? shown.from.x - cx : 0}px`,
          ['--dy' as string]: `${shown.from ? shown.from.y - cy : -cy}px`
        }}
      />
    </div>
  )
}

if (isMock) document.body.classList.add('mock')
createRoot(document.getElementById('root')!).render(<Overlay />)
