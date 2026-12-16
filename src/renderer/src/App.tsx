import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppState, BoardState, ChatEvent, ChatMessage, ContextInfo, Settings as S } from '../../shared/types'
import { api, isMock } from './api'
import { Orb, type OrbState } from './components/Orb'
import { LeftSidebar } from './components/LeftSidebar'
import { RightSidebar } from './components/RightSidebar'
import { Chat, type Streaming } from './components/Chat'
import { Composer } from './components/Composer'
import { Settings } from './components/Settings'
import { AgentDrawer } from './components/AgentDrawer'
import { SkyButton } from './components/Sky'
import { VoiceInput } from './voice/input'
import { SentenceSplitter, Speaker } from './voice/speaker'

const ORB_LABEL: Record<OrbState, string> = {
  idle: '轻触光点 · 开始语音对话',
  listening: '正在聆听',
  hearing: '请讲',
  thinking: '思索中',
  speaking: '正在回应'
}

const SUGGESTIONS = ['帮我策划一场产品发布会', '调研一下新能源车出海的机会', '把下周的工作排一排', '你现在都在忙些什么？']

export default function App() {
  const [settings, setSettings] = useState<S | null>(null)
  const [board, setBoard] = useState<BoardState>({ projects: [], tasks: [], agents: [], reminders: [] })
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [streaming, setStreaming] = useState<Streaming | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [voiceOn, setVoiceOn] = useState(false)
  const [orb, setOrb] = useState<OrbState>('idle')
  const [showSettings, setShowSettings] = useState(false)
  const [agentId, setAgentId] = useState<string | null>(null)
  const [focusProject, setFocusProject] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const input = useMemo(() => new VoiceInput(), [])
  const speaker = useMemo(() => new Speaker(), [])
  const splitter = useRef(new SentenceSplitter())
  const [ctx, setCtx] = useState<ContextInfo | null>(null)
  const voiceRef = useRef(false)
  const busyRef = useRef(false)
  const settingsRef = useRef<S | null>(null)
  voiceRef.current = voiceOn
  busyRef.current = !!streaming
  settingsRef.current = settings

  const flash = useCallback((msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 4200)
  }, [])

  // 回到聆听
  const backToListening = useCallback(() => {
    if (!voiceRef.current) {
      setOrb('idle')
      return
    }
    input.resume()
    setOrb('listening')
  }, [input])

  // ── 初始化 ──
  useEffect(() => {
    let off1 = (): void => {}
    let off2 = (): void => {}
    void api.getState().then((s: AppState) => {
      setSettings(s.settings)
      setBoard({ projects: s.projects, tasks: s.tasks, agents: s.agents, reminders: s.reminders ?? [] })
      setMessages(s.messages)
      setCtx(s.context)
      if (!s.settings.deepseekKey && !isMock) setShowSettings(true)
    })
    off1 = api.onBoard(setBoard)
    off2 = api.onChat((e: ChatEvent) => onChat(e))
    return () => {
      off1()
      off2()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const externalTurn = useRef(false)
  const speaking = (): boolean => !externalTurn.current && voiceRef.current && (settingsRef.current?.autoSpeak ?? true)

  const onChat = (e: ChatEvent): void => {
    switch (e.type) {
      case 'start':
        externalTurn.current = !!e.external
        setError(null)
        splitter.current = new SentenceSplitter()
        setStreaming({ id: e.id, content: '', tools: [], thinking: true })
        setOrb('thinking')
        break
      case 'thinking':
        setStreaming((s) => (s && s.id === e.id ? { ...s, thinking: e.active } : s))
        break
      case 'tool':
        setStreaming((s) => (s && s.id === e.id ? { ...s, tools: [...s.tools, e.label] } : s))
        break
      case 'delta':
        setStreaming((s) => (s && s.id === e.id ? { ...s, content: s.content + e.text } : s))
        if (speaking()) for (const sentence of splitter.current.push(e.text)) speaker.enqueue(sentence)
        break
      case 'done':
        setStreaming(null)
        if (e.message.content) setMessages((m) => [...m, e.message])
        if (speaking()) {
          const rest = splitter.current.flush()
          if (rest.trim()) speaker.enqueue(rest)
        }
        if (!speaker.busy) backToListening()
        break
      case 'error':
        setStreaming(null)
        setError(e.error)
        backToListening()
        break
      case 'context':
        setCtx(e.info)
        break
      case 'note':
      case 'user':
        setMessages((m) => [...m, e.message])
        break
    }
  }

  // ── 语音引擎 ──
  useEffect(() => {
    input.onSpeechStart = () => {
      if (voiceRef.current) setOrb('hearing')
    }
    input.onUtterance = async (b64) => {
      input.pause()
      setOrb('thinking')
      try {
        const text = await api.asr(b64)
        if (!text || text.replace(/[。，,.!?！？\s]/g, '').length === 0) return backToListening()
        send(text, true)
      } catch (err: any) {
        flash(err?.message ?? String(err))
        backToListening()
      }
    }
    speaker.onStart = () => {
      input.pause()
      setOrb('speaking')
    }
    speaker.onIdle = () => {
      if (!busyRef.current) backToListening()
    }
    speaker.onError = (m) => flash(m)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input, speaker, backToListening, flash])

  // 提醒到点：语音播报（可在设置里关闭）
  useEffect(
    () =>
      api.onReminder((text) => {
        if (settingsRef.current?.reminderSpeak === false) return
        speaker.enqueue(`提醒：${text}`)
      }),
    [speaker]
  )

  // 进入 Sky 模式时，主窗口的语音对话让出麦克风
  useEffect(
    () =>
      api.onSkyActive((on) => {
        if (on && voiceRef.current) {
          input.stop()
          speaker.stop()
          setVoiceOn(false)
          setOrb('idle')
        }
      }),
    [input, speaker]
  )

  const toggleVoice = async (): Promise<void> => {
    if (voiceOn) {
      input.stop()
      speaker.stop()
      setVoiceOn(false)
      if (!streaming) setOrb('idle')
      return
    }
    try {
      const ok = await api.requestMic()
      if (!ok) return flash('未获得麦克风权限：请在「系统设置 › 隐私与安全性 › 麦克风」中允许玄枢。')
      await input.start()
      setVoiceOn(true)
      voiceRef.current = true
      if (!streaming) setOrb('listening')
      else input.pause()
    } catch (err: any) {
      flash('无法打开麦克风：' + (err?.message ?? err))
    }
  }

  const onOrbClick = (): void => {
    if (orb === 'speaking') {
      speaker.stop()
      backToListening()
      return
    }
    void toggleVoice()
  }

  const send = (text: string, fromVoice = false): void => {
    speaker.stop()
    if (voiceRef.current) input.pause()
    setMessages((m) => [...m, { id: 'local-' + Date.now(), role: 'user', content: text, createdAt: Date.now(), voice: fromVoice }])
    void api.send(text, { voice: voiceRef.current })
  }

  const stop = (): void => {
    void api.stop()
    speaker.stop()
  }

  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        if (agentId) setAgentId(null)
        else if (showSettings) setShowSettings(false)
        else stop()
      }
      if (e.key === ',' && e.metaKey) {
        e.preventDefault()
        setShowSettings(true)
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })

  const level = useCallback((): number => {
    if (isMock) {
      const t = performance.now() / 1000
      return Math.max(0, 0.35 + 0.3 * Math.sin(t * 7) * Math.sin(t * 2.1) + 0.2 * Math.sin(t * 13))
    }
    return orb === 'speaking' ? speaker.sample() : input.level
  }, [orb, input, speaker])
  if (isMock) (window as any).__orb = setOrb
  const empty = messages.length === 0 && !streaming

  return (
    <div className="app">
      <div className="titlebar">
        <div className="brand">
          <span className="seal">玄</span>
          <span className="brand-name">玄 枢</span>
          <span className="brand-sub">SUPER AGENT</span>
          <SkyButton onError={flash} />
        </div>
      </div>

      <LeftSidebar
        board={board}
        focusProject={focusProject}
        onFocusProject={setFocusProject}
        onAgent={setAgentId}
        onSettings={() => setShowSettings(true)}
        onWorkspace={() => api.openWorkspace()}
      />

      <main className={`center ${empty ? 'is-empty' : ''}`}>
        <div className="orb-wrap">
          <Orb state={orb} level={level} onClick={onOrbClick} />
          <div className={`orb-label st-${orb}`}>
            <span>{ORB_LABEL[orb]}</span>
          </div>
        </div>

        {empty ? (
          <div className="welcome">
            <h1>有何吩咐</h1>
            <p>说出你想完成的事。玄枢会立项、拆解，并派遣子智能体替你奔走。</p>
            <div className="suggest">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <Chat messages={messages} streaming={streaming} error={error} />
        )}

        <div className="composer-wrap">
          <Composer
            busy={!!streaming}
            voiceOn={voiceOn}
            thinking={!!settings?.mainThinking}
            model={settings?.mainModel ?? ''}
            context={ctx ?? undefined}
            onCompact={() => void api.compactNow()}
            onSend={(t) => send(t)}
            onStop={stop}
            onVoice={toggleVoice}
            onThinking={async () => settings && setSettings(await api.saveSettings({ mainThinking: !settings.mainThinking }))}
          />
          <div className="hint">
            Enter 发送 · Shift+Enter 换行 · Esc 停止 · ⌘, 设置
            {messages.length > 0 && (
              <button
                className="link"
                onClick={async () => {
                  await api.clearChat()
                  setMessages([])
                }}
              >
                清空对话
              </button>
            )}
          </div>
        </div>
      </main>

      <RightSidebar board={board} focusProject={focusProject} onAgent={setAgentId} />

      {agentId && <AgentDrawer id={agentId} board={board} onClose={() => setAgentId(null)} />}
      {showSettings && settings && <Settings initial={settings} onClose={() => setShowSettings(false)} onSaved={setSettings} />}
      {toast && <div className="toast">{toast}</div>}
      <div className="grain" />
    </div>
  )
}
