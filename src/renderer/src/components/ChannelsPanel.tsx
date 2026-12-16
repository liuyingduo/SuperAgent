import { useEffect, useState } from 'react'
import { Check, ChevronDown, QrCode, ShieldCheck, X } from 'lucide-react'
import type { ChannelConfig, ChannelId, GatewayState, Settings } from '../../../shared/types'
import { api } from '../api'
import { Toggle } from './Settings'

interface Def {
  id: ChannelId
  name: string
  mark: string
  vendor: string
  desc: string
  fields: { key: string; label: string; secret?: boolean; placeholder?: string }[]
  steps: string[]
  docs: string
}

const DEFS: Def[] = [
  {
    id: 'weixin',
    name: '微信',
    mark: '微',
    vendor: '腾讯官方 iLink 机器人接口',
    desc: '扫码绑定后，在微信里直接和玄枢单聊。与 OpenClaw 的微信渠道同一套官方协议，不登录你的个人号。',
    fields: [],
    steps: [
      '点「扫码绑定」，用手机微信扫描二维码并在手机上确认；如果手机上出现数字，按提示填进来。',
      '绑定后，微信里会出现与机器人的对话，直接发消息即可。',
      '目前只支持单聊；扫码的人会自动加入允许名单。'
    ],
    docs: 'https://github.com/Tencent/openclaw-weixin'
  },
  {
    id: 'feishu',
    name: '飞书',
    mark: '飞',
    vendor: '企业自建应用 · 长连接',
    desc: '在飞书单聊或群里 @ 机器人与玄枢对话。使用长连接接收消息，无需公网地址。',
    fields: [
      { key: 'appId', label: 'App ID', placeholder: 'cli_xxxxxxxx' },
      { key: 'appSecret', label: 'App Secret', secret: true }
    ],
    steps: [
      '打开飞书开放平台 open.feishu.cn → 创建「企业自建应用」，在「添加应用能力」里添加「机器人」。',
      '「权限管理」开通：im:message.p2p_msg:readonly（单聊消息）、im:message.group_at_msg:readonly（群里 @ 机器人的消息）、im:message:send_as_bot（发消息）、im:resource（收发图片、语音和文件）。',
      '「凭证与基础信息」复制 App ID、App Secret 填到下面，点「保存并连接」。',
      '连接成功后，到「事件与回调 › 事件配置」选「使用长连接接收事件」，添加事件「接收消息 im.message.receive_v1」（须在本机已连接时保存）。',
      '「版本管理与发布」创建版本并发布。之后在飞书里搜索机器人即可对话，群里需要 @ 它。'
    ],
    docs: 'https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case'
  },
  {
    id: 'dingtalk',
    name: '钉钉',
    mark: '钉',
    vendor: '企业内部应用机器人 · Stream 模式',
    desc: '在钉钉单聊或群里 @ 机器人与玄枢对话。Stream 模式无需公网地址。',
    fields: [
      { key: 'clientId', label: 'Client ID（AppKey）', placeholder: 'dingxxxxxxxx' },
      { key: 'clientSecret', label: 'Client Secret（AppSecret）', secret: true }
    ],
    steps: [
      '打开钉钉开放平台 open-dev.dingtalk.com → 应用开发 → 创建「企业内部应用」。',
      '「添加应用能力」选「机器人」，消息接收模式选「Stream 模式」，填好名称后发布。',
      '「凭证与基础信息」复制 Client ID 和 Client Secret 填到下面，点「保存并连接」。',
      '若希望子智能体完成后主动回报、发送图片和文件，在「权限管理」开通「企业内机器人发送消息」权限。语音、文件、视频只能在单聊里发给机器人；机器人发文件仅支持 PDF、Word、Excel、ZIP、RAR。',
      '在钉钉里搜索机器人即可单聊；拉进群后 @ 它对话。'
    ],
    docs: 'https://open.dingtalk.com/document/orgapp/robot-overview'
  },
  {
    id: 'wecom',
    name: '企业微信',
    mark: '企',
    vendor: '智能机器人 API 模式 · 长连接',
    desc: '在企业微信单聊或群里 @ 智能机器人与玄枢对话，回复以流式消息呈现。',
    fields: [
      { key: 'botId', label: 'Bot ID' },
      { key: 'secret', label: 'Secret', secret: true }
    ],
    steps: [
      '企业微信 → 工作台 → 智能机器人 → 创建机器人，选择「API 模式」。',
      '「API 配置 › 连接方式」选「使用长连接」，复制 Bot ID 和 Secret 填到下面，点「保存并连接」。',
      '同一个机器人同一时间只能有一个长连接；切回回调模式会断开这里的连接。',
      '在企业微信里找到机器人单聊，或拉进群后 @ 它。'
    ],
    docs: 'https://developer.work.weixin.qq.com/document/path/101463'
  }
]

const empty = (): ChannelConfig => ({ enabled: false, policy: 'pairing', allow: [], creds: {} })
const STATE_CN = { off: '未启用', connecting: '连接中', online: '在线', error: '异常' } as const

export function ChannelsPanel({ s, setS }: { s: Settings; setS: (fn: (p: Settings) => Settings) => void }) {
  const [gw, setGw] = useState<GatewayState | null>(null)
  const [drafts, setDrafts] = useState<Partial<Record<ChannelId, ChannelConfig>>>({})
  const [open, setOpen] = useState<Partial<Record<ChannelId, boolean>>>({})
  const [busy, setBusy] = useState<Partial<Record<ChannelId, boolean>>>({})
  const [pin, setPin] = useState('')

  useEffect(() => {
    void api.gatewayState().then((g) => {
      setGw(g)
      setDrafts(structuredClone(g.channels))
    })
    return api.onGateway(setGw)
  }, [])

  if (!gw) return <p className="empty">正在读取渠道状态…</p>

  const cfgOf = (id: ChannelId): ChannelConfig => drafts[id] ?? gw.channels[id] ?? empty()
  const live = (id: ChannelId): ChannelConfig => gw.channels[id] ?? empty()
  const patch = (id: ChannelId, p: Partial<ChannelConfig>): void => setDrafts((d) => ({ ...d, [id]: { ...cfgOf(id), ...p } }))
  const setCred = (id: ChannelId, k: string, v: string): void => patch(id, { creds: { ...cfgOf(id).creds, [k]: v } })

  const apply = async (id: ChannelId, enabled: boolean): Promise<void> => {
    setBusy((b) => ({ ...b, [id]: true }))
    const c = { ...cfgOf(id), enabled, allow: live(id).allow }
    patch(id, { enabled })
    await api.saveChannel(id, c)
    setBusy((b) => ({ ...b, [id]: false }))
  }

  const wl = gw.weixinLogin

  return (
    <div className="coders channels">
      <p className="coders-intro">
        把玄枢接到常用的聊天工具里：不在电脑前时，也能在手机上吩咐它、派活、看进度。所有渠道共用同一个大脑和看板；从聊天里派出的子智能体完成后，结果会自动发回那个聊天。玄枢需要保持运行。
      </p>
      <p className="channels-safe">
        <ShieldCheck size={13} strokeWidth={1.6} />
        玄枢能读取本机文件、调度编程智能体，所以陌生人第一次发消息时只会收到配对码，需要你在这里批准后才能对话。
      </p>
      <p className="coders-intro">
        支持文字、语音、图片、文件和视频：图片会被看懂、语音转成文字、PDF / Word / 文本会读出内容（扫描件逐页识别）、视频会抽帧看画面并听写对白，原件存在工作区的「收件箱」里。玄枢也能把报告、表格、图片等文件直接发回聊天，子智能体的交付物完成后会自动发过去。
      </p>
      <Toggle
        label="语音消息用语音回复"
        hint="对方发语音时，除文字外再回一条语音（目前飞书支持；微信、钉钉、企业微信回文字）"
        on={s.channelVoiceReply !== false}
        set={(v) => {
          setS((p) => ({ ...p, channelVoiceReply: v }))
          void api.saveSettings({ channelVoiceReply: v })
        }}
      />

      {gw.pending.length > 0 && (
        <div className="pending">
          <h4>等待批准</h4>
          {gw.pending.map((p) => (
            <div key={p.channel + p.senderId} className="pending-row">
              <span className="pending-ch">{DEFS.find((d) => d.id === p.channel)?.name}</span>
              <span className="pending-who">
                <b>{p.name}</b>
                <em>配对码 {p.code} · 「{p.text}」</em>
              </span>
              <button className="primary small" onClick={() => api.approveContact(p.channel, p.senderId, true)}>
                <Check size={12} strokeWidth={2} />
                批准
              </button>
              <button className="ghost small" onClick={() => api.approveContact(p.channel, p.senderId, false)}>
                拒绝
              </button>
            </div>
          ))}
        </div>
      )}

      <ul className="coder-list">
        {DEFS.map((d) => {
          const c = cfgOf(d.id)
          const st = gw.status[d.id] ?? { state: 'off', detail: '未启用' }
          const enabled = live(d.id).enabled
          const cls = st.state === 'online' ? 'st-ready' : st.state === 'connecting' ? 'st-auth' : st.state === 'error' ? 'st-error' : 'st-none'
          const bound = d.id === 'weixin' && !!live('weixin').creds.bound
          return (
            <li key={d.id} className={`coder ${cls}`}>
              <div className="coder-head">
                <span className="coder-mark">{d.mark}</span>
                <span className="coder-title">
                  <b>{d.name}</b>
                  <em>{d.vendor}</em>
                </span>
                <span className={`pill ${st.state === 'online' ? 'ready' : st.state === 'connecting' ? 'auth' : st.state === 'error' ? 'bad' : ''}`}>{STATE_CN[st.state]}</span>
              </div>
              <p className="coder-desc">{d.desc}</p>
              {st.state !== 'off' && <p className={`ch-detail ${st.state}`}>{st.detail}</p>}

              {d.fields.length > 0 && (
                <div className="ch-fields">
                  {d.fields.map((f) => (
                    <label key={f.key} className="field">
                      <span className="f-label">{f.label}</span>
                      <input
                        type={f.secret ? 'password' : 'text'}
                        value={c.creds[f.key] ?? ''}
                        placeholder={f.placeholder}
                        spellCheck={false}
                        onChange={(e) => setCred(d.id, f.key, e.target.value)}
                      />
                    </label>
                  ))}
                </div>
              )}

              {d.id === 'weixin' && (
                <div className="wx">
                  {bound ? (
                    <p className="wx-bound">已绑定{live('weixin').creds.userId ? ` · ${live('weixin').creds.userId.slice(0, 18)}…` : ''}</p>
                  ) : wl && wl.stage !== 'done' ? (
                    <div className="wx-login">
                      {wl.qr && wl.stage === 'qr' ? <img src={wl.qr} alt="微信扫码" /> : <span className="wx-qr-ph"><QrCode size={28} strokeWidth={1.2} /></span>}
                      <div>
                        <p className={wl.stage === 'error' ? 'bad' : ''}>{wl.detail}</p>
                        {wl.stage === 'pin' && (
                          <div className="wx-pin">
                            <input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder="手机上显示的数字" />
                            <button
                              className="primary small"
                              onClick={() => {
                                void api.weixinPin(pin)
                                setPin('')
                              }}
                            >
                              提交
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>
              )}

              <div className="coder-config ch-policy">
                <span className="ch-label">谁可以对话</span>
                <div className="seg">
                  <button className={c.policy === 'pairing' ? 'on' : ''} onClick={() => patch(d.id, { policy: 'pairing' })}>
                    需我批准
                  </button>
                  <button className={c.policy === 'open' ? 'on' : ''} onClick={() => patch(d.id, { policy: 'open' })}>
                    所有人
                  </button>
                </div>
                {c.policy === 'open' && <em className="ch-warn">任何能找到机器人的人都能让玄枢读文件、派活，请谨慎</em>}
              </div>

              {live(d.id).allow.length > 0 && (
                <div className="ch-allow">
                  {live(d.id).allow.map((x) => (
                    <span key={x.id} className="chip-contact" title={x.id}>
                      {x.name}
                      <button onClick={() => api.removeContact(d.id, x.id)} title="移出允许名单">
                        <X size={10} strokeWidth={2} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="coder-btns">
                {d.id === 'weixin' ? (
                  bound ? (
                    <>
                      <button className="primary small" disabled={busy[d.id]} onClick={() => apply(d.id, true)}>
                        {enabled ? '保存' : '启用'}
                      </button>
                      {enabled && (
                        <button className="ghost small" onClick={() => apply(d.id, false)}>
                          暂停
                        </button>
                      )}
                      <button className="ghost small" onClick={() => confirm('解除微信绑定？') && api.weixinLogout()}>
                        解除绑定
                      </button>
                    </>
                  ) : (
                    <button className="primary small" onClick={() => api.weixinLogin()}>
                      <QrCode size={12} strokeWidth={1.8} />
                      {wl && wl.stage !== 'done' && wl.stage !== 'error' ? '刷新二维码' : '扫码绑定'}
                    </button>
                  )
                ) : (
                  <>
                    <button className="primary small" disabled={busy[d.id]} onClick={() => apply(d.id, true)}>
                      {busy[d.id] ? '连接中…' : enabled ? '保存并重连' : '保存并连接'}
                    </button>
                    {enabled && (
                      <button className="ghost small" onClick={() => apply(d.id, false)}>
                        断开
                      </button>
                    )}
                  </>
                )}
                <button className="ghost small" onClick={() => setOpen((o) => ({ ...o, [d.id]: !o[d.id] }))}>
                  接入步骤
                  <ChevronDown size={12} strokeWidth={1.6} className={open[d.id] ? 'flip' : ''} />
                </button>
              </div>

              {open[d.id] && (
                <ol className="ch-steps">
                  {d.steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                  <li className="ch-docs">
                    官方文档：
                    <a href={d.docs} target="_blank" rel="noreferrer">
                      {d.docs.replace(/^https:\/\//, '').slice(0, 60)}
                    </a>
                  </li>
                </ol>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
