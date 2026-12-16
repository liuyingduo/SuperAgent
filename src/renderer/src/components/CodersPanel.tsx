import { useEffect, useRef, useState } from 'react'
import { Download, KeyRound, RefreshCw, Terminal, Zap } from 'lucide-react'
import type { CoderId, CoderInfo, CoderPref, CoderTest, Settings as S } from '../../../shared/types'
import { api } from '../api'

interface Props {
  s: S
  setS: (fn: (p: S) => S) => void
  save: () => Promise<S>
}

const prefOf = (s: S, id: CoderId): CoderPref => ({ enabled: true, model: '', ...(s.coders?.[id] ?? {}) })

export function CodersPanel({ s, setS, save }: Props) {
  const [list, setList] = useState<CoderInfo[] | null>(null)
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState<Record<string, string>>({})
  const [logs, setLogs] = useState<Record<string, string[]>>({})
  const [results, setResults] = useState<Record<string, CoderTest>>({})

  const scan = async (): Promise<void> => {
    setScanning(true)
    setList(await api.detectCoders())
    setScanning(false)
  }

  useEffect(() => {
    void scan()
    return api.onInstallLog(({ id, line }) => setLogs((l) => ({ ...l, [id]: [...(l[id] ?? []), line].slice(-200) })))
  }, [])

  const setPref = (id: CoderId, patch: Partial<CoderPref>): void =>
    setS((p) => ({ ...p, coders: { ...p.coders, [id]: { ...prefOf(p, id), ...patch } } }))

  const run = async (id: CoderId, kind: 'install' | 'test' | 'auth'): Promise<void> => {
    setBusy((b) => ({ ...b, [id]: kind }))
    setResults((r) => {
      const n = { ...r }
      delete n[id]
      return n
    })
    if (kind === 'install') {
      setLogs((l) => ({ ...l, [id]: [] }))
      const r = await api.installCoder(id)
      setResults((x) => ({ ...x, [id]: r }))
      await scan()
    } else if (kind === 'test') {
      await save()
      const r = await api.testCoder(id)
      setResults((x) => ({ ...x, [id]: r }))
    } else {
      await api.authCoder(id)
      setResults((x) => ({ ...x, [id]: { ok: true, detail: '已在「终端」中打开认证流程，完成后点「重新探测」。' } }))
    }
    setBusy((b) => ({ ...b, [id]: '' }))
  }

  const installed = list?.filter((c) => c.installed) ?? []

  return (
    <div className="coders">
      <p className="coders-intro">
        玄枢会把真正需要动手的编程工作——写代码、改仓库、运行命令与测试——委派给本机的编程智能体，在后台执行，进度实时显示在左侧栏与「灵枢动态」中。
      </p>

      <div className="coders-global">
        <label className="field">
          <span className="f-label">默认编程智能体</span>
          <select value={s.defaultCoder} onChange={(e) => setS((p) => ({ ...p, defaultCoder: e.target.value as S['defaultCoder'] }))}>
            <option value="auto">自动选择</option>
            {installed.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="toggle" onClick={() => setS((p) => ({ ...p, coderAutonomy: !p.coderAutonomy }))}>
          <span className={`switch ${s.coderAutonomy ? 'on' : ''}`}>
            <i />
          </span>
          <span>
            完全自主
            <em>允许直接改文件、执行命令，无需逐条确认（后台运行时无法弹窗确认）</em>
          </span>
        </div>
        <div className="coders-actions">
          <button className="ghost small" onClick={scan} disabled={scanning}>
            <RefreshCw size={12} strokeWidth={1.6} className={scanning ? 'spinning' : ''} />
            {scanning ? '探测中…' : '重新探测'}
          </button>
          <button className="ghost small" onClick={async () => !(await api.openCCSwitch()) && alert('未在「应用程序」中找到 CC Switch。')}>
            <KeyRound size={12} strokeWidth={1.6} />
            打开 CC Switch
          </button>
        </div>
      </div>

      {!list && <p className="empty">正在探测本机工具…</p>}
      <ul className="coder-list">
        {list?.map((c) => {
          const pref = prefOf(s, c.id)
          const b = busy[c.id]
          const r = results[c.id]
          const log = logs[c.id]
          const state = !c.installed ? 'none' : c.auth === 'missing' ? 'auth' : 'ready'
          return (
            <li key={c.id} className={`coder st-${state} ${pref.enabled ? '' : 'off'}`}>
              <div className="coder-head">
                <span className="coder-mark">{c.name.slice(0, 1)}</span>
                <div className="coder-title">
                  <b>{c.name}</b>
                  <em>{c.vendor}</em>
                </div>
                <span className={`pill ${state}`}>
                  {state === 'ready' ? '已就绪' : state === 'auth' ? '待认证' : c.appOnly ? '仅装了桌面应用' : '未安装'}
                </span>
                {c.installed && (
                  <span className={`switch ${pref.enabled ? 'on' : ''}`} title={pref.enabled ? '已启用' : '已停用'} onClick={() => setPref(c.id, { enabled: !pref.enabled })}>
                    <i />
                  </span>
                )}
              </div>
              <p className="coder-desc">{c.desc}</p>
              <div className="coder-meta">
                {c.installed ? (
                  <>
                    <span>{c.version ?? '已安装'}</span>
                    <span title={c.path}>{c.path?.replace(/^\/Users\/[^/]+/, '~')}</span>
                    <span className={c.auth === 'missing' ? 'warn' : ''}>{c.authLabel}</span>
                  </>
                ) : (
                  <span className="cmd">{c.installCmd}</span>
                )}
              </div>

              {c.installed && (
                <div className="coder-config">
                  {c.id === 'claude' && (
                    <div className="seg">
                      <button className={(pref.source ?? autoSource(s, c)) === 'native' ? 'on' : ''} onClick={() => setPref('claude', { source: 'native' })}>
                        跟随本机配置
                      </button>
                      <button className={(pref.source ?? autoSource(s, c)) === 'deepseek' ? 'on' : ''} onClick={() => setPref('claude', { source: 'deepseek' })}>
                        使用 DeepSeek
                      </button>
                    </div>
                  )}
                  <input
                    className="coder-model"
                    value={pref.model}
                    placeholder={c.id === 'claude' && (pref.source ?? autoSource(s, c)) === 'deepseek' ? `模型（默认 ${s.subModel}）` : '模型（留空使用默认）'}
                    onChange={(e) => setPref(c.id, { model: e.target.value })}
                  />
                </div>
              )}

              <div className="coder-btns">
                {!c.installed ? (
                  <button className="primary small" disabled={!!b} onClick={() => run(c.id, 'install')}>
                    <Download size={13} strokeWidth={1.8} />
                    {b === 'install' ? '安装中…' : '一键安装'}
                  </button>
                ) : (
                  <>
                    <button className="ghost small" disabled={!!b} onClick={() => run(c.id, 'auth')}>
                      <Terminal size={12} strokeWidth={1.6} />
                      去认证
                    </button>
                    <button className="ghost small" disabled={!!b} onClick={() => run(c.id, 'test')}>
                      <Zap size={12} strokeWidth={1.6} />
                      {b === 'test' ? '测试中…' : '测试'}
                    </button>
                  </>
                )}
                {r && <span className={r.ok ? 'ok' : 'bad'}>{r.detail}</span>}
              </div>

              {log && log.length > 0 && <InstallLog lines={log} />}
            </li>
          )
        })}
      </ul>
      <p className="coders-foot">认证只需完成一次。需要切换账号或服务商时，用 CC Switch 等工具修改即可，玄枢会自动沿用本机配置。</p>
    </div>
  )
}

/** 与主进程一致：Claude Code 未手动选择来源时，本机已配置则跟随本机，否则用 DeepSeek */
function autoSource(s: S, c: CoderInfo): 'native' | 'deepseek' {
  if (c.authLabel.includes('本机配置') || c.authLabel.includes('已登录')) return 'native'
  return s.deepseekKey ? 'deepseek' : 'native'
}

function InstallLog({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLPreElement>(null)
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight })
  }, [lines])
  return (
    <pre className="install-log" ref={ref}>
      {lines.join('\n')}
    </pre>
  )
}
