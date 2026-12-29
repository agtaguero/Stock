import { contextBridge, ipcRenderer } from 'electron'
import type { Cursor, DesktopBridge, StreamMessage } from '@stock/contracts'

async function invoke<T>(op: string, input?: unknown): Promise<T> {
  const result = await ipcRenderer.invoke('stock:request', op, input)
  if (!result.ok) throw new Error(result.reason)
  return result.value as T
}

let generation = 0
const bridge: DesktopBridge = {
  dailyPreview: data => invoke('dailyPreview', data),
  dailyCommit: command => invoke('dailyCommit', command),
  dailyDiscard: ticket => invoke('dailyDiscard', ticket),
  dailyEditions: before => invoke('dailyEditions', before),
  dailySeries: query => invoke('dailySeries', query),
  localProbe: command => invoke('localProbe', command),
  snapshot: at => invoke('snapshot', { at }),
  trial: (symbol, at) => invoke('trial', { symbol, at }),
  detail: (symbol, at, period = '1d') => invoke('detail', { symbol, at, period }),
  preferences: library => invoke('preferences', library),
  save: (library, prefs) => invoke('save', { library, prefs }),
  stream(from, library, receive) {
    const id = ++generation
    const handler = (_: Electron.IpcRendererEvent, streamId: number, payload: StreamMessage) => {
      if (streamId === id && generation === id) receive(payload)
    }
    ipcRenderer.on('stock:message', handler)
    ipcRenderer.send('stock:subscribe', { from, library, id })
    return () => {
      ipcRenderer.removeListener('stock:message', handler)
      ipcRenderer.send('stock:unsubscribe', id)
    }
  },
  publish: cursor => ipcRenderer.send('stock:publish', cursor),
  onCursor: listener => {
    const handler = (_: Electron.IpcRendererEvent, cursor: Cursor) => listener(cursor)
    ipcRenderer.on('stock:cursor', handler)
    return () => ipcRenderer.removeListener('stock:cursor', handler)
  },
  newWindow: (cursor, mode) => ipcRenderer.send('stock:new', { cursor, mode }),
  initialWindow: () => invoke('initial'),
  notices: (library, at) => invoke('notices', { library, at }),
  alertActivity: (library, at) => invoke('alertActivity', { library, at }),
  diagnostics: () => invoke('diagnostics'),
  sourceCheck: step => invoke('sourceCheck', step),
  onServer: listener => {
    const handler = (_: Electron.IpcRendererEvent, online: boolean, changed: boolean) =>
      listener(online, changed)
    ipcRenderer.on('stock:health', handler)
    return () => ipcRenderer.removeListener('stock:health', handler)
  },
  onPreferences: listener => {
    const handler = (
      _: Electron.IpcRendererEvent,
      library: Parameters<typeof listener>[0],
      prefs: Parameters<typeof listener>[1],
    ) => listener(library, prefs)
    ipcRenderer.on('stock:preferences', handler)
    return () => ipcRenderer.removeListener('stock:preferences', handler)
  },
  status: () => invoke('status'),
  research: (query = {}) => invoke('research', query),
  researchCommand: command => invoke('researchCommand', command),
  connect: config => invoke('connect', config),
  backup: () => invoke('backup'),
  loadSample: () => invoke('load'),
  loadTick: sequence => invoke('loadTick', sequence),
  runs: () => invoke('runs'),
  prepare: (period, batchId) => invoke('prepare', { period, batchId }),
  verify: input => invoke('verify', input),
}
contextBridge.exposeInMainWorld('guanchao', bridge)
