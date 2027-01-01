import { contextBridge, ipcRenderer, webFrame } from 'electron'
import type { Cursor, DesktopBridge, StreamMessage } from '@stock/contracts'

async function invoke<T>(op: string, input?: unknown): Promise<T> {
  const result = await ipcRenderer.invoke('stock:request', op, input)
  if (!result.ok) throw new Error(result.reason)
  return result.value as T
}

let generation = 0
// Electron page zoom is independent of the compositor's output scale.
const displayScale = () => window.devicePixelRatio / webFrame.getZoomFactor()

const bridge: DesktopBridge = {
  onlineQuote: symbol => invoke('onlineQuote', symbol),
  adjustedHistory: symbol => invoke('adjustedHistory', symbol),
  referenceHistory: symbol => invoke('referenceHistory', symbol),
  dayReference: input => invoke('dayReference', input),
  minuteArchive: input => invoke('minuteArchive', input),
  stockSnapshot: symbol => invoke('stockSnapshot', symbol),
  historyComparison: target => invoke('historyComparison', target),
  longHistory: target => invoke('longHistory', target),
  rangeAdjusted: target => invoke('rangeAdjusted', target),
  marketBreadth: () => invoke('marketBreadth'),
  marketTable: date => invoke('marketTable', date),
  marketFactors: date => invoke('marketFactors', date),
  marketClose: kind => invoke('marketClose', kind),
  stockDirectory: market => invoke('stockDirectory', market),
  quoteGroup: symbols => invoke('quoteGroup', symbols),
  cancelQuote: () => invoke('cancelQuote'),
  onScaleMismatch: listener => {
    let timer: number | undefined
    let target: number | undefined
    let last = false
    const check = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const mismatch = target !== undefined && Math.abs(displayScale() - target) > 0.02
        if (mismatch !== last) listener(mismatch)
        last = mismatch
      }, 1800)
    }
    const inspect = (_: Electron.IpcRendererEvent, scale?: number) => {
      target = scale
      window.clearTimeout(timer)
      window.removeEventListener('resize', check)
      if (!scale) {
        last = false
        return listener(false)
      }
      window.addEventListener('resize', check)
      check()
    }
    ipcRenderer.on('stock:display', inspect)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('resize', check)
      ipcRenderer.removeListener('stock:display', inspect)
    }
  },
  adaptWindow: (cursor, mode) => invoke('adaptWindow', { cursor, mode, scale: displayScale() }),
  confirmDisplay: () => ipcRenderer.send('stock:display-ready', displayScale()),
  onWindowRead: getState => {
    const read = (_: Electron.IpcRendererEvent, id: number) => {
      ipcRenderer.send('stock:window-state', id, getState())
    }
    ipcRenderer.on('stock:read-window', read)
    return () => ipcRenderer.removeListener('stock:read-window', read)
  },
  detachedWindows: () => invoke('detachedWindows'),
  recallWindow: id => invoke('recallWindow', id),
  dailyAsOf: query => invoke('dailyAsOf', query),
  dailyQuoteEvidence: data => invoke('dailyQuoteEvidence', data),
  dailyQuoteFreshness: data => invoke('dailyQuoteFreshness', data),
  dailyQuoteFreshnessSample: () => invoke('dailyQuoteFreshnessSample'),
  dailyJointClocks: (a, b) => invoke('dailyJointClocks', [a, b]),
  dailyJointClocksSample: () => invoke('dailyJointClocksSample'),
  dailyQuotePairSample: () => invoke('dailyQuotePairSample'),
  dailyQuotePairs: (a, b, cutoff) => invoke('dailyQuotePairs', [a, b, cutoff]),
  dailyBeginReview: (a, b, filter) => invoke('dailyBeginReview', [a, b, filter]),
  dailyReviewPage: (ticket, filter) => invoke('dailyReviewPage', [ticket, filter]),
  dailyEndReview: ticket => invoke('dailyEndReview', ticket),
  dailyCompareFiles: (a, b, filter) => invoke('dailyCompareFiles', [a, b, filter]),
  incomeReview: data => invoke('incomeReview', data),
  dailyPreview: data => invoke('dailyPreview', data),
  dailyCommit: command => invoke('dailyCommit', command),
  dailyDiscard: ticket => invoke('dailyDiscard', ticket),
  dailyEditions: before => invoke('dailyEditions', before),
  dailySeries: query => invoke('dailySeries', query),
  localProbe: command => invoke('localProbe', command),
  snapshot: at => invoke('snapshot', { at }),
  intake: at => invoke('intake', { at }),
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
  pilot: () => invoke('pilot'),
  pilotResources: () => invoke('pilotResources'),
  impactLimits: () => invoke('impactLimits'),
  pilotArchive: before => invoke('pilotArchive', before),
  pilotAt: revision => invoke('pilotAt', revision),
  pilotCommand: command => invoke('pilotCommand', command),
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
