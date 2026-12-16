import { useEffect, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { api } from '../api'
import type { SkyPermissions } from '../../../shared/types'

const ITEMS: { key: keyof SkyPermissions; name: string; why: string; required: boolean }[] = [
  { key: 'accessibility', name: '辅助功能', why: '读取窗口里的按钮和输入框，替你点击、打字', required: true },
  { key: 'microphone', name: '麦克风', why: '全程用嘴说', required: true },
  { key: 'screen', name: '屏幕录制', why: '需要「看一眼」图片、图表或网页画面时用', required: false }
]

/** 用户明确选择过「不开录屏直接进入」，之后不再因为录屏拦着他 */
const SKIP_SCREEN = 'xs.sky.skipScreen'

/** 标题栏上的入口：点一下进入 Sky 模式，缺权限时先弹出授权面板 */
export function SkyButton({ onError }: { onError: (msg: string) => void }): ReactElement {
  const [sheet, setSheet] = useState(false)
  const [busy, setBusy] = useState(false)

  const go = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      const p = await api.skyPermissions()
      if (p.screen) localStorage.removeItem(SKIP_SCREEN)
      // 权限都在进入之前要好，避免进去后对话到一半弹出系统授权框
      if (!p.accessibility || !p.microphone || (!p.screen && !localStorage.getItem(SKIP_SCREEN))) {
        setSheet(true)
        return
      }
      const r = await api.skyStart()
      if (!r.ok) {
        if (r.error?.includes('辅助功能')) setSheet(true)
        else onError(r.error ?? 'Sky 模式启动失败')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button className={`sky-btn ${busy ? 'busy' : ''}`} onClick={() => void go()} title="进入 Sky 模式：全程用嘴操控电脑（⌃⌥空格）">
        <span className="sky-dot" />
        Turn to Sky
      </button>
      {/* 按钮在标题栏里，标题栏不接收点击且是拖动区；面板必须挂到 body 上 */}
      {sheet &&
        createPortal(
          <SkySheet
            onClose={() => setSheet(false)}
            onReady={(p) => {
              if (!p.screen) localStorage.setItem(SKIP_SCREEN, '1')
              setSheet(false)
              void go()
            }}
          />,
          document.body
        )}
    </>
  )
}

function SkySheet({ onClose, onReady }: { onClose: () => void; onReady: (p: SkyPermissions) => void }): ReactElement {
  const [p, setP] = useState<SkyPermissions | null>(null)
  const refresh = (): void => void api.skyPermissions().then(setP)

  useEffect(() => {
    refresh()
    // 用户去系统设置里打开开关后回来，自动刷新
    const t = setInterval(refresh, 1500)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(t)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  const ready = !!p && ITEMS.every((i) => !i.required || p[i.key])
  const [askedScreen, setAskedScreen] = useState(false)

  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal sky-sheet">
        <header>
          <div>
            <h2>Turn to Sky</h2>
            <p>进入后玄枢会收起窗口，停在屏幕顶部的刘海处。你只管说，它看屏幕、点按钮、打字。动一下鼠标就能收回控制。</p>
          </div>
          <button className="icon" onClick={onClose}>
            <X size={16} strokeWidth={1.4} />
          </button>
        </header>
        <div className="sky-perms">
          {ITEMS.map((i) => {
            const ok = !!p?.[i.key]
            return (
              <div key={i.key} className={`sky-perm ${ok ? 'ok' : ''}`}>
                <span className="state">{ok ? '✓' : i.required ? '!' : '·'}</span>
                <div>
                  <b>
                    {i.name}
                    {!i.required && <em>建议</em>}
                  </b>
                  <span>{i.why}</span>
                </div>
                {ok ? (
                  <span className="granted">已开启</span>
                ) : (
                  <button
                    onClick={() => {
                      if (i.key === 'screen') setAskedScreen(true)
                      void api.skyOpenPermission(i.key)
                    }}
                  >
                    去开启
                  </button>
                )}
              </div>
            )
          })}
        </div>
        {askedScreen && !p?.screen && (
          <p className="sky-note sky-hint">
            「录屏与系统录音」列表里还是没有玄枢？点列表下方的「+」，在「应用程序」里选「玄枢」加进去，再打开开关。
          </p>
        )}
        <p className="sky-note">
          在「系统设置 › 隐私与安全性」里找到「玄枢」，打开开关后回到这里即可。屏幕录制开启后，系统会要求退出并重新打开玄枢才生效。
          {ready && !p?.screen && ' 不开屏幕录制也能进入：Sky 会只按界面结构操作，看不了图片和网页画面，以后也不会中途弹框。'}
        </p>
        <footer>
          <button className="ghost" onClick={onClose}>
            以后再说
          </button>
          <button className="primary" disabled={!ready} onClick={() => p && onReady(p)}>
            {ready && !p?.screen ? '不开录屏，直接进入' : '进入 Sky'}
          </button>
        </footer>
      </div>
    </div>
  )
}
