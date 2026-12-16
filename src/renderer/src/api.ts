import type { SuperAgentAPI } from '../../shared/types'
import { createMockApi } from './mock'

declare global {
  interface Window {
    api?: SuperAgentAPI
  }
}

/** 在 Electron 中使用真实接口；在浏览器中预览时使用演示数据 */
export const isMock = typeof window !== 'undefined' && !window.api
export const api: SuperAgentAPI = window.api ?? createMockApi()
