import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { BoardState, ChatEvent, CoderId, GatewayState, SkyState, SuperAgentAPI, TtsChunk } from '../shared/types'

const on = <T>(channel: string, cb: (v: T) => void): (() => void) => {
  const h = (_e: IpcRendererEvent, v: T): void => cb(v)
  ipcRenderer.on(channel, h)
  return () => ipcRenderer.removeListener(channel, h)
}

const api: SuperAgentAPI = {
  getState: () => ipcRenderer.invoke('state'),
  onBoard: (cb) => on<BoardState>('board', cb),
  onChat: (cb) => on<ChatEvent>('chat', cb),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  send: (text, opts) => ipcRenderer.invoke('chat:send', text, opts),
  stop: () => ipcRenderer.invoke('chat:stop'),
  clearChat: () => ipcRenderer.invoke('chat:clear'),
  compactNow: () => ipcRenderer.invoke('chat:compact'),
  asr: (b64) => ipcRenderer.invoke('voice:asr', b64),
  tts: (text) => ipcRenderer.invoke('voice:tts', text),
  ttsStream: (reqId, text) => ipcRenderer.invoke('voice:tts-stream', reqId, text),
  ttsCancel: () => ipcRenderer.invoke('voice:tts-cancel'),
  onTtsChunk: (cb) => {
    const h = (_e: unknown, c: TtsChunk): void => cb(c)
    ipcRenderer.on('tts:chunk', h)
    return () => ipcRenderer.removeListener('tts:chunk', h)
  },
  testDeepseek: () => ipcRenderer.invoke('test:deepseek'),
  testDashscope: () => ipcRenderer.invoke('test:dashscope'),
  requestMic: () => ipcRenderer.invoke('mic:request'),
  openWorkspace: (projectId) => ipcRenderer.invoke('workspace:open', projectId),
  openFile: (projectId, file) => ipcRenderer.invoke('workspace:file', projectId, file),
  setTaskStatus: (id, status) => ipcRenderer.invoke('task:status', id, status),
  deleteProject: (id) => ipcRenderer.invoke('project:delete', id),
  stopAgent: (id) => ipcRenderer.invoke('agent:stop', id),
  removeAgent: (id) => ipcRenderer.invoke('agent:remove', id),
  openPath: (p) => ipcRenderer.invoke('path:open', p),
  continueAgent: (id, text) => ipcRenderer.invoke('agent:continue', id, text),
  addTask: (projectId, title) => ipcRenderer.invoke('task:add', projectId, title),
  updateTask: (id, patch) => ipcRenderer.invoke('task:update', id, patch),
  deleteTask: (id) => ipcRenderer.invoke('task:delete', id),
  updateProject: (id, patch) => ipcRenderer.invoke('project:update', id, patch),
  detectCoders: () => ipcRenderer.invoke('coders:detect'),
  installCoder: (id) => ipcRenderer.invoke('coders:install', id),
  onInstallLog: (cb) => on<{ id: CoderId; line: string }>('coders:log', cb),
  authCoder: (id) => ipcRenderer.invoke('coders:auth', id),
  testCoder: (id) => ipcRenderer.invoke('coders:test', id),
  openCCSwitch: () => ipcRenderer.invoke('coders:ccswitch'),
  gatewayState: () => ipcRenderer.invoke('gateway:state'),
  onGateway: (cb) => {
    const h = (_e: unknown, s: GatewayState): void => cb(s)
    ipcRenderer.on('gateway', h)
    return () => ipcRenderer.removeListener('gateway', h)
  },
  saveChannel: (id, cfg) => ipcRenderer.invoke('gateway:save', id, cfg),
  approveContact: (id, sender, ok) => ipcRenderer.invoke('gateway:approve', id, sender, ok),
  removeContact: (id, sender) => ipcRenderer.invoke('gateway:remove', id, sender),
  weixinLogin: () => ipcRenderer.invoke('gateway:wx-login'),
  weixinPin: (code) => ipcRenderer.invoke('gateway:wx-pin', code),
  weixinLogout: () => ipcRenderer.invoke('gateway:wx-logout'),
  skyPermissions: () => ipcRenderer.invoke('sky:perms'),
  skyOpenPermission: (kind) => ipcRenderer.invoke('sky:open-perm', kind),
  skyStart: () => ipcRenderer.invoke('sky:start'),
  skyStop: () => ipcRenderer.invoke('sky:stop'),
  onSkyActive: (cb) => on<boolean>('sky:active', cb),
  cancelReminder: (id) => ipcRenderer.invoke('reminder:cancel', id),
  onReminder: (cb) => on<string>('reminder', cb),
  skyScreen: () => ipcRenderer.invoke('sky:screen'),
  onSkyState: (cb) => on<SkyState>('sky:state', cb),
  onSkyAudio: (cb) => on<Uint8Array>('sky:audio', cb),
  onSkyFlush: (cb) => on<void>('sky:flush', () => cb()),
  skyMic: (pcm) => ipcRenderer.send('sky:mic', pcm),
  skyCancel: () => ipcRenderer.send('sky:cancel'),
  skyHover: (inside) => ipcRenderer.send('sky:hover', inside)
}

contextBridge.exposeInMainWorld('api', api)
