// 视觉模型：看图说话（Sky 看屏幕、消息渠道收到的图片共用）
import type { Settings } from '../shared/types'
import { dashscopeHost } from './voice'

/** 看图（可传多张，按顺序，如视频抽帧） */
export async function visionAsk(s: Settings, image: Buffer | Buffer[], prompt: string, mime = 'image/jpeg'): Promise<string> {
  const images = Array.isArray(image) ? image : [image]
  if (!s.dashscopeKey) throw new Error('未填写阿里云百炼 API Key，无法识别图片')
  const res = await fetch(`${dashscopeHost(s)}/compatible-mode/v1/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${s.dashscopeKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: s.skyVisionModel || 'qwen3.8-flash',
      enable_thinking: false,
      messages: [
        {
          role: 'user',
          content: [
            ...images.map((b) => ({ type: 'image_url', image_url: { url: `data:${mime};base64,${b.toString('base64')}` } })),
            { type: 'text', text: prompt }
          ]
        }
      ]
    })
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`视觉模型 ${res.status}：${text.slice(0, 160)}`)
  return String(JSON.parse(text).choices?.[0]?.message?.content ?? '').trim()
}
