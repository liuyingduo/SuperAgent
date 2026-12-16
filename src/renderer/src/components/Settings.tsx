import { useState } from 'react'
import { X } from 'lucide-react'
import type { Settings as S, TestResult } from '../../../shared/types'
import { api } from '../api'
import { CodersPanel } from './CodersPanel'
import { ChannelsPanel } from './ChannelsPanel'

// 不同语音合成模型各有自己的音色，不能混用
const VOICE_SETS: { match: (m: string) => boolean; voices: string[][] }[] = [
  {
    match: (m) => m.startsWith('qwen-audio') && m.includes('plus'),
    voices: [
      ['longanlingxin', '龙安灵心 · 知心温暖'],
      ['longanlufeng', '龙安鲁风 · 明亮开朗']
    ]
  },
  {
    match: (m) => m.startsWith('qwen-audio'),
    voices: [['longanhuan_v3.6', '龙安欢 · 自然亲切']]
  },
  {
    match: (m) => m.startsWith('qwen3-tts') || m.startsWith('qwen-tts'),
    voices: [
      ['Cherry', '芊悦 · 阳光亲切'],
      ['Serena', '苏瑶 · 温柔知性'],
      ['Ethan', '晨煦 · 阳光男声'],
      ['Chelsie', '千雪 · 二次元'],
      ['Elias', '墨讲师 · 沉稳学者'],
      ['Nofish', '不吃鱼 · 设计师'],
      ['Ryan', '甜茶 · 戏感十足'],
      ['Dylan', '晓东 · 北京话'],
      ['Jada', '阿珍 · 上海话'],
      ['Sunny', '晴儿 · 四川话'],
      ['Rocky', '阿强 · 粤语'],
      ['Kiki', '阿清 · 粤语']
    ]
  }
]
const voicesFor = (model: string): string[][] => VOICE_SETS.find((v) => v.match(model))?.voices ?? []

export function Settings({ initial, onClose, onSaved }: { initial: S; onClose: () => void; onSaved: (s: S) => void }) {
  const [s, setS] = useState<S>(initial)
  const [ds, setDs] = useState<TestResult | null>(null)
  const [dc, setDc] = useState<TestResult | null>(null)
  const [busy, setBusy] = useState('')
  const [tab, setTab] = useState<'models' | 'coders' | 'channels'>('models')
  const set = <K extends keyof S>(k: K, v: S[K]): void => setS((p) => ({ ...p, [k]: v }))

  const save = async (): Promise<S> => {
    const r = await api.saveSettings(s)
    onSaved(r)
    return r
  }

  const test = async (which: 'ds' | 'dc'): Promise<void> => {
    setBusy(which)
    await save()
    const r = which === 'ds' ? await api.testDeepseek() : await api.testDashscope()
    ;(which === 'ds' ? setDs : setDc)(r)
    setBusy('')
  }

  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <header>
          <div>
            <h2>设置</h2>
            <p>密钥仅保存在本机。</p>
            <nav className="tabs">
              <button className={tab === 'models' ? 'on' : ''} onClick={() => setTab('models')}>
                模型与语音
              </button>
              <button className={tab === 'coders' ? 'on' : ''} onClick={() => setTab('coders')}>
                编程智能体
              </button>
              <button className={tab === 'channels' ? 'on' : ''} onClick={() => setTab('channels')}>
                消息渠道
              </button>
            </nav>
          </div>
          <button className="icon" onClick={onClose}>
            <X size={16} strokeWidth={1.4} />
          </button>
        </header>

        {tab === 'channels' ? (
          <div className="modal-body">
            <ChannelsPanel s={s} setS={setS} />
          </div>
        ) : tab === 'coders' ? (
          <div className="modal-body">
            <CodersPanel s={s} setS={setS} save={save} />
          </div>
        ) : (
        <div className="modal-body">
          <section>
            <h3>
              <span>DeepSeek</span>
              <em>主对话 · 子智能体</em>
            </h3>
            <Field label="API Key">
              <input type="password" value={s.deepseekKey} placeholder="sk-…" onChange={(e) => set('deepseekKey', e.target.value)} />
            </Field>
            <Field label="接口地址">
              <input value={s.deepseekBase} onChange={(e) => set('deepseekBase', e.target.value)} />
            </Field>
            <div className="grid2">
              <Field label="主对话模型">
                <input list="ds-models" value={s.mainModel} onChange={(e) => set('mainModel', e.target.value)} />
              </Field>
              <Field label="子智能体模型">
                <input list="ds-models" value={s.subModel} onChange={(e) => set('subModel', e.target.value)} />
              </Field>
            </div>
            <datalist id="ds-models">
              <option value="deepseek-flash">V4.1 Flash · 最新</option>
              <option value="deepseek-v4-pro">V4 Pro · 最强</option>
            </datalist>
            <div className="grid2">
              <Toggle label="主对话深度思考" hint="更周密，但语音回应会稍慢" on={s.mainThinking} set={(v) => set('mainThinking', v)} />
              <Toggle label="子智能体深度思考" hint="推荐开启" on={s.subThinking} set={(v) => set('subThinking', v)} />
            </div>
            <div className="grid2">
              <Field label="上下文窗口（tokens）" hint="留空按模型自动：DeepSeek 官方为 1M">
                <input
                  type="number"
                  min={8000}
                  step={1000}
                  value={s.contextWindow || ''}
                  placeholder="自动（1,000,000）"
                  onChange={(e) => set('contextWindow', Math.max(0, Number(e.target.value) || 0))}
                />
              </Field>
              <Field label="自动压缩阈值" hint="上下文用到这个比例时，把早期对话压缩成摘要">
                <select value={String(s.compactAt || 0.9)} onChange={(e) => set('compactAt', Number(e.target.value))}>
                  {[0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95].map((v) => (
                    <option key={v} value={v}>
                      {Math.round(v * 100)}%
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Test busy={busy === 'ds'} result={ds} onTest={() => test('ds')} />
          </section>

          <section>
            <h3>
              <span>阿里云百炼</span>
              <em>语音识别 · 语音合成</em>
            </h3>
            <Field label="API Key">
              <input type="password" value={s.dashscopeKey} placeholder="sk-… 或 Token Plan 套餐的 sk-sp-…" onChange={(e) => set('dashscopeKey', e.target.value)} />
              {s.dashscopeKey.startsWith('sk-sp-') && <span className="f-note">已识别为 Token Plan 套餐 Key，将自动使用套餐专用地址。</span>}
            </Field>
            <Field label="接口地址" hint="国际站可改为 https://dashscope-intl.aliyuncs.com">
              <input value={s.dashscopeBase} onChange={(e) => set('dashscopeBase', e.target.value)} />
            </Field>
            <Field label="业务空间 ID" hint="选填 · 若 Qwen-Audio 系列调用失败，填入百炼控制台的 Workspace ID">
              <input value={s.dashscopeWorkspace} placeholder="例如 ws-xxxxxxxx" onChange={(e) => set('dashscopeWorkspace', e.target.value)} />
            </Field>
            <div className="grid2">
              <Field label="语音识别模型">
                <input list="asr-models" value={s.asrModel} onChange={(e) => set('asrModel', e.target.value)} />
              </Field>
              <Field label="语音合成模型">
                <input
                  list="tts-models"
                  value={s.ttsModel}
                  onChange={(e) => {
                    const model = e.target.value
                    const vs = voicesFor(model)
                    setS((p) => ({ ...p, ttsModel: model, ttsVoice: vs.length && !vs.some(([id]) => id === p.ttsVoice) ? vs[0][0] : p.ttsVoice }))
                  }}
                />
              </Field>
            </div>
            <datalist id="asr-models">
              <option value="qwen-audio-3.0-asr-flash">Qwen-Audio 3.0 · 方言口音更强</option>
              <option value="qwen3-asr-flash">Qwen3-ASR</option>
            </datalist>
            <datalist id="tts-models">
              <option value="qwen-audio-3.0-tts-plus">Qwen-Audio 3.0 Plus · 最自然</option>
              <option value="qwen-audio-3.0-tts-flash">Qwen-Audio 3.0 Flash · 更快</option>
              <option value="qwen3-tts-flash">Qwen3-TTS · 多方言音色</option>
            </datalist>
            <Field label="音色" hint="也可直接填写音色 ID（含复刻音色）">
              {voicesFor(s.ttsModel).length > 0 && (
                <div className="voices">
                  {voicesFor(s.ttsModel).map(([id, name]) => (
                    <button key={id} className={s.ttsVoice === id ? 'on' : ''} onClick={() => set('ttsVoice', id)}>
                      <b>{name.split(' · ')[0]}</b>
                      <span>{name.split(' · ')[1]}</span>
                    </button>
                  ))}
                </div>
              )}
              <input className="voice-id" value={s.ttsVoice} onChange={(e) => set('ttsVoice', e.target.value)} />
            </Field>
            <Toggle label="语音对话时朗读回复" hint="未配置百炼时使用 macOS 系统语音" on={s.autoSpeak} set={(v) => set('autoSpeak', v)} />
            <Toggle label="语音对话时快速回答" hint="语音时跳过深度思考，约快 1 秒开口；文字对话不受影响" on={s.voiceFast} set={(v) => set('voiceFast', v)} />
            <Toggle label="到点提醒时语音播报" hint="除系统通知外，用当前音色念出提醒内容" on={s.reminderSpeak !== false} set={(v) => set('reminderSpeak', v)} />
            <Test busy={busy === 'dc'} result={dc} onTest={() => test('dc')} />
          </section>

          <section>
            <h3>
              <span>Sky 模式</span>
              <em>全程用嘴操控电脑 · ⌃⌥空格</em>
            </h3>
            <div className="grid2">
              <Field label="实时语音模型" hint="自动：Token Plan 用 qwen-audio-3.0-realtime-plus；填了业务空间 ID 用能看视频的全模态模型">
                <input list="sky-models" value={s.skyModel} placeholder="auto" onChange={(e) => set('skyModel', e.target.value.trim() || 'auto')} />
              </Field>
              <Field label="看屏幕的视觉模型">
                <input list="sky-vision" value={s.skyVisionModel} onChange={(e) => set('skyVisionModel', e.target.value)} />
              </Field>
            </div>
            <datalist id="sky-models">
              <option value="auto">按 Key 自动选择</option>
              <option value="qwen-audio-3.0-realtime-plus">Qwen-Audio 3.0 实时 · Token Plan 可用</option>
              <option value="qwen3.8-omni-flash-realtime">Qwen3.8-Omni 实时 · 能看屏幕视频，需业务空间 ID</option>
              <option value="qwen3.5-omni-plus-realtime">Qwen3.5-Omni-Plus 实时</option>
            </datalist>
            <datalist id="sky-vision">
              <option value="qwen3.8-flash">Qwen3.8-Flash · 快</option>
              <option value="qwen3.7-plus">Qwen3.7-Plus · 更准</option>
            </datalist>
            <div className="grid2">
              <Field label="发送 / 删除前等待" hint="期间动鼠标、按 Esc 或说「停」即可取消">
                <select value={String(s.skyDelay ?? 3)} onChange={(e) => set('skyDelay', Number(e.target.value))}>
                  {[0, 2, 3, 5, 8].map((v) => (
                    <option key={v} value={v}>
                      {v ? `${v} 秒` : '不等待'}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Sky 音色" hint="留空沿用上面的音色">
                <input value={s.skyVoice} placeholder={s.ttsVoice} onChange={(e) => set('skyVoice', e.target.value.trim())} />
              </Field>
            </div>
          </section>

          <section>
            <h3>
              <span>称呼</span>
              <em>玄枢如何称呼你</em>
            </h3>
            <Field label="你的称呼">
              <input value={s.userName} placeholder="例如：刘总" onChange={(e) => set('userName', e.target.value)} />
            </Field>
          </section>
        </div>
        )}

        <footer>
          <button className="ghost" onClick={onClose}>
            取消
          </button>
          <button
            className="primary"
            onClick={async () => {
              await save()
              onClose()
            }}
          >
            保存
          </button>
        </footer>
      </div>
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span className="f-label">
        {label}
        {hint && <em>{hint}</em>}
      </span>
      {children}
    </label>
  )
}

export function Toggle({ label, hint, on, set }: { label: string; hint?: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <div className="toggle" onClick={() => set(!on)}>
      <span className={`switch ${on ? 'on' : ''}`}>
        <i />
      </span>
      <span>
        {label}
        {hint && <em>{hint}</em>}
      </span>
    </div>
  )
}

function Test({ busy, result, onTest }: { busy: boolean; result: TestResult | null; onTest: () => void }) {
  return (
    <div className="test">
      <button className="ghost small" onClick={onTest} disabled={busy}>
        {busy ? '测试中…' : '保存并测试连接'}
      </button>
      {result && <span className={result.ok ? 'ok' : 'bad'}>{result.detail}</span>}
    </div>
  )
}
