import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  Tray,
  screen,
  session,
  type WebContents,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { StartWindow } from '@stock/contracts'
import { QuoteReader } from './quotes'
import { Authority } from './backend'
import { WindowStateRequests, sameWindowState } from './windowState'
import { library, messages, ServiceError } from './protocol'
import { subscribe } from './replay'
import { minimum, windowSize, recoverBounds } from './windowBounds'

app.setName('观潮 Stock P1')
if (process.platform === 'linux') app.commandLine.appendSwitch('class', 'guanchao-stock-p1')
app.setAppUserModelId('io.github.agtaguero.guanchao.p1')
const home = process.env.GUANCHAO_HOME
  ? resolve(process.env.GUANCHAO_HOME)
  : join(app.getPath('appData'), 'GuanchaoStock-P1')
app.setPath('userData', home)
app.setPath('sessionData', join(home, 'web'))
const independent = app.requestSingleInstanceLock()
const source =
  (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
  pathToFileURL(join(__dirname, '../renderer/index.html')).href
const allowed = (url: string) => url.split('#')[0] === new URL(source).href
const windows = new Map<WebContents, StartWindow>()
const streams = new Map<WebContents, { id: number; close: () => void }>()
let active: BrowserWindow | undefined
let server: Authority
const quotes = new QuoteReader((url, init) =>
  session.fromPartition('guanchao-quotes', { cache: false }).fetch(url, init),
)
let quitting = false
let backgroundTray: Tray | undefined
let heartbeat: ReturnType<typeof setInterval> | undefined

function unsubscribe(contents: WebContents) {
  streams.get(contents)?.close()
  streams.delete(contents)
}
function trusted({ sender, senderFrame }: IpcMainEvent | IpcMainInvokeEvent) {
  return (
    windows.has(sender) &&
    !sender.isDestroyed() &&
    senderFrame === sender.mainFrame &&
    allowed(senderFrame.url)
  )
}
function onlyMain(contents: WebContents) {
  return active?.webContents === contents
}

function recoverWindow(win: BrowserWindow) {
  if (win.isDestroyed() || win.isMinimized() || win.isMaximized() || win.isFullScreen()) return
  const bounds = win.getBounds()
  const areas = screen.getAllDisplays().map(display => display.workArea)
  const next = recoverBounds(bounds, areas, screen.getDisplayMatching(bounds).workArea)
  if (next) win.setBounds(next)
}

function open(start: StartWindow = null, staged = false) {
  const child = !!start
  const area =
    child && active && !active.isDestroyed()
      ? screen.getDisplayMatching(active.getBounds()).workArea
      : screen.getPrimaryDisplay().workArea
  const win = new BrowserWindow({
    title: child ? '观潮 · 副窗' : '观潮',
    ...windowSize(child ? { width: 1080, height: 760 } : { width: 1440, height: 900 }, area),
    minWidth: minimum.width,
    minHeight: minimum.height,
    backgroundColor: '#edf2f4',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      devTools: !app.isPackaged,
    },
  })
  const contents = win.webContents
  if (!child) active = win
  windows.set(contents, start)
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', e => {
    e.preventDefault()
  })
  contents.on('will-attach-webview', event => event.preventDefault())
  contents.on('did-start-loading', () => {
    if (onlyMain(contents)) quotes.cancel()
    unsubscribe(contents)
  })
  contents.on('render-process-gone', () => unsubscribe(contents))
  win.once('closed', () => {
    unsubscribe(contents)
    windows.delete(contents)
    affected.delete(contents)
    selections.cancel(contents)
    if (!child) {
      quotes.cancel()
      active = undefined
      for (const secondary of BrowserWindow.getAllWindows()) if (secondary !== win) secondary.close()
    }
  })
  win.on('restore', () => recoverWindow(win))
  const reveal = () => {
    win.off('ready-to-show', reveal)
    contents.off('did-finish-load', reveal)
    if (!win.isDestroyed() && !win.isVisible()) win.show()
  }
  if (!staged) win.once('ready-to-show', reveal)
  // A Wayland compositor can defer the first frame of an unmapped surface.
  // Let the document's initial load break that wait, for secondary windows too.
  if (!staged && process.platform === 'linux' && process.env.WAYLAND_DISPLAY) {
    contents.once('did-finish-load', reveal)
  }
  void win.loadURL(source).catch(() => win.close())
  return win
}

// A Wayland client cannot rely on global coordinates. A secondary that was
// open at removal can request rescaling. The primary may also recall one
// explicitly, even if it is clipped at the correct scale.
const affected = new Set<WebContents>()
const candidates = new Map<WebContents, (scale?: number) => void>()
const replacing = new Set<WebContents>()
const selections = new WindowStateRequests()

function outputChange(removed: boolean) {
  if (process.platform !== 'linux' || !process.env.WAYLAND_DISPLAY) return
  const displays = screen.getAllDisplays()
  if (displays.length !== 1) {
    for (const c of affected) if (!c.isDestroyed()) c.send('stock:display')
    affected.clear()
    for (const cancel of candidates.values()) cancel()
    return
  }
  if (removed) {
    for (const [c, start] of windows)
      if (start && !c.isDestroyed() && !candidates.has(c)) affected.add(c)
  }
  for (const c of affected) if (!c.isDestroyed()) c.send('stock:display', displays[0]!.scaleFactor)
}

function availableChildren(sender: WebContents) {
  if (!onlyMain(sender)) throw new ServiceError('只能在主窗找回副窗')
  if (quitting || screen.getAllDisplays().length !== 1) return []
  return [...affected].filter(c => !c.isDestroyed() && !replacing.has(c) && windows.get(c))
}

async function recallWindow(sender: WebContents, input: unknown) {
  const id = messages.recallWindow.parse(input)
  const child = availableChildren(sender).find(c => c.id === id)
  if (!child) throw new ServiceError('副窗或显示器已变更，请重新打开多屏')
  const state = await selections.read(child)
  if (!state || !availableChildren(sender).includes(child))
    throw new ServiceError('副窗未就绪，请先暂停播放并关闭弹层')
  return replaceWindow(child, state)
}

function replaceWindow(sender: WebContents, state: NonNullable<StartWindow>, oldScale?: number) {
  const displays = screen.getAllDisplays()
  const old = BrowserWindow.fromWebContents(sender)
  if (
    !old ||
    !affected.has(sender) ||
    onlyMain(sender) ||
    replacing.has(sender) ||
    displays.length !== 1 ||
    quitting
  )
    throw new ServiceError('当前副窗无需重新适配')
  const target = displays[0]!.scaleFactor
  if (oldScale !== undefined && Math.abs(target - oldScale) <= 0.02)
    throw new ServiceError('当前比例已恢复')
  if (windows.size >= 8) throw new ServiceError('请先关闭一个其他副窗，再重新适配')
  const next = open(state, true)
  const fresh = next.webContents
  replacing.add(sender)
  return new Promise<void>((resolve, reject) => {
    let checking = false
    const cancel = () => finish(false)
    const timer = setTimeout(cancel, 15000)
    const finish = (matches: boolean) => {
      if (!candidates.delete(fresh)) return
      clearTimeout(timer)
      replacing.delete(sender)
      old.off('closed', cancel)
      next.off('closed', cancel)
      if (
        matches &&
        !old.isDestroyed() &&
        !next.isDestroyed() &&
        !quitting &&
        affected.has(sender) &&
        screen.getAllDisplays().length === 1 &&
        screen.getPrimaryDisplay().scaleFactor === target
      ) {
        if (old.isMaximized()) next.maximize()
        next.show()
        old.close()
        resolve()
      } else {
        if (!next.isDestroyed()) next.close()
        reject(new ServiceError('未能核对副窗画面，请保留原窗并重试'))
      }
    }
    candidates.set(fresh, observed => {
      if (observed === undefined) return cancel()
      if (Math.abs(observed - target) > 0.02 || !Number.isFinite(observed)) {
        // Fractional output scale can arrive after the initial surface is mapped.
        // The old window remains intact until both states and the scale agree.
        if (checking) return cancel()
        if (!next.isVisible()) next.show()
        return
      }
      if (checking) return
      checking = true
      void Promise.all([selections.read(sender), selections.read(fresh)]).then(([a, b]) =>
        finish(sameWindowState(a, state) && sameWindowState(b, state)),
      )
    })
    old.once('closed', cancel)
    next.once('closed', cancel)
  })
}

function filePair(a: Uint8Array, b: Uint8Array) {
  const request = new Uint8Array(4 + a.length + b.length)
  new DataView(request.buffer).setUint32(0, a.length)
  request.set(a, 4)
  request.set(b, 4 + a.length)
  return request
}

function listen() {
  ipcMain.handle('stock:request', async (event, op: unknown, input: unknown) => {
    if (!trusted(event)) return { ok: false, reason: '窗口未授权' }
    async function run() {
      if (
        (op === 'incomeReview' ||
          op === 'localProbe' ||
          (typeof op === 'string' && op.startsWith('daily'))) &&
        !onlyMain(event.sender)
      ) {
        throw new ServiceError('仅可在主窗口使用本机接入')
      }
      switch (op) {
        case 'onlineQuote':
        case 'quoteGroup':
        case 'adjustedHistory':
        case 'rangeAdjusted':
        case 'referenceHistory':
        case 'dayReference':
        case 'stockSnapshot':
        case 'minuteArchive':
        case 'historyComparison':
        case 'longHistory':
        case 'marketBreadth':
        case 'marketFactors':
        case 'marketTable':
        case 'marketClose':
        case 'stockDirectory':
        case 'cancelQuote':
          if (!onlyMain(event.sender)) throw new ServiceError('请在主窗口查看沪深行情')
          if (op === 'marketBreadth') return quotes.breadth()
          if (op === 'marketFactors') return quotes.marketFactors(input)
          if (op === 'marketTable') return quotes.marketTable(input)
          if (op === 'marketClose') return quotes.marketClose(input)
          if (op === 'quoteGroup') return quotes.group(input)
          if (op === 'stockDirectory') return quotes.directory(input)
          if (op === 'referenceHistory') return quotes.reference(input)
          if (op === 'dayReference') return quotes.dayReference(input)
          if (op === 'stockSnapshot') return quotes.stockSnapshot(input)
          if (op === 'minuteArchive') return quotes.minuteArchive(input)
          if (op === 'historyComparison') return quotes.history(input)
          if (op === 'longHistory') return quotes.longHistory(input)
          if (op === 'rangeAdjusted') return quotes.rangeAdjusted(input)
          if (op === 'adjustedHistory') return quotes.adjusted(input)
          return op === 'onlineQuote' ? quotes.get(input) : quotes.cancel()
        case 'dailyReviewPage': {
          const [ticket, filter] = messages.dailyReviewPage.parse(input)
          return server.localOnly('review/page', { ticket, ...filter })
        }
        case 'dailyEndReview':
          return server.localOnly('review/discard', { ticket: messages.dailyEndReview.parse(input) })
        case 'dailyBeginReview':
        case 'dailyCompareFiles': {
          const [a, b, filter] = messages.dailyCompareFiles.parse(input)
          const params = new URLSearchParams(filter ? { ...filter, page: String(filter.page) } : {})
          if (op === 'dailyBeginReview') params.set('indexed', 'true')
          return server.localOnly('compare-files' + (params.size ? '?' + params : ''), filePair(a, b))
        }
        case 'incomeReview':
          return server.localOnly('income', messages.incomeReview.parse(input))
        case 'dailyAsOf':
          return server.localOnly('as-of', messages.dailyAsOf.parse(input))
        case 'dailyQuoteEvidence':
          return server.localOnly('quote-evidence', messages.dailyQuoteEvidence.parse(input))
        case 'dailyQuoteFreshness':
          return server.localOnly('quote-freshness', messages.dailyQuoteFreshness.parse(input))
        case 'dailyQuoteFreshnessSample':
          return server.localOnly('quote-freshness/sample')
        case 'dailyJointClocksSample':
          return server.localOnly('joint-clocks/sample')
        case 'dailyJointClocks': {
          const [a, b] = messages.dailyJointClocks.parse(input)
          return server.localOnly('joint-clocks', filePair(a, b))
        }
        case 'dailyQuotePairSample':
          return server.localOnly('quote-pairs/sample')
        case 'dailyQuotePairs': {
          const [a, b, cutoff] = messages.dailyQuotePairs.parse(input)
          const suffix = cutoff ? '?' + new URLSearchParams({ cutoff }) : ''
          return server.localOnly('quote-pairs' + suffix, filePair(a, b))
        }
        case 'dailyPreview':
          return server.localOnly('preview', messages.dailyPreview.parse(input))
        case 'dailyCommit':
          return server.localOnly('commit', messages.dailyCommit.parse(input))
        case 'dailyDiscard':
          return server.localOnly('discard?ticket=' + messages.dailyDiscard.parse(input), {})
        case 'dailyEditions': {
          const before = messages.dailyEditions.parse(input)
          return server.localOnly(before ? 'editions?before=' + before : 'editions')
        }
        case 'dailySeries': {
          const query = messages.dailySeries.parse(input)
          const params = new URLSearchParams({ version: String(query.version) })
          if (query.query) params.set('query', query.query)
          if (query.symbol) params.set('symbol', query.symbol)
          if (query.before) params.set('before', query.before)
          return server.localOnly('series?' + params)
        }
        case 'localProbe':
          return server.localOnly('probe', messages.localProbe.parse(input))
        case 'adaptWindow': {
          const { cursor, mode, scale } = messages.adaptWindow.parse(input)
          return replaceWindow(event.sender, { cursor, mode }, scale)
        }
        case 'detachedWindows':
          return Promise.all(
            availableChildren(event.sender).map(async c => ({
              id: c.id,
              state: await selections.read(c),
            })),
          )
        case 'recallWindow':
          return recallWindow(event.sender, input)
        case 'initial':
          return windows.get(event.sender)
        case 'status':
          return server.status()
        case 'pilot':
          if (!onlyMain(event.sender)) throw new ServiceError('请在主窗口查看投研演练')
          return server.localOnly('pilot')
        case 'pilotResources':
          if (!onlyMain(event.sender)) throw new ServiceError('请在主窗口核对演练配额')
          if (input !== undefined) throw new ServiceError('仅允许内置样例')
          return server.localOnly('pilot/resources', {})
        case 'impactLimits':
          if (!onlyMain(event.sender)) throw new ServiceError('请在主窗口核对运行限制')
          if (input !== undefined) throw new ServiceError('仅允许内置样例')
          return server.localOnly('pilot/limits', {})
        case 'pilotAt':
          if (!onlyMain(event.sender)) throw new ServiceError('请在主窗口查看历史演练')
          return server.localOnly('pilot/archive/' + messages.pilotAt.parse(input))
        case 'pilotArchive': {
          if (!onlyMain(event.sender)) throw new ServiceError('请在主窗口查看操作记录')
          const before = messages.pilotArchive.parse(input)
          return server.localOnly('pilot/archive' + (before ? '?before=' + before : ''))
        }
        case 'pilotCommand':
          if (!onlyMain(event.sender)) throw new ServiceError('请在主窗口控制投研演练')
          return server.localOnly('pilot/commands', messages.pilotCommand.parse(input))
        case 'research': {
          if (!onlyMain(event.sender)) throw new ServiceError('请在主窗口查看研究计划')
          const query = messages.research.parse(input)
          const params = new URLSearchParams()
          if (query.operation) params.set('operation', query.operation)
          if (query.plan) params.set('plan', String(query.plan))
          return server.send('research' + (params.size ? '?' + params : ''))
        }
        case 'researchCommand': {
          if (!onlyMain(event.sender)) throw new ServiceError('请在主窗口控制研究计划')
          return server.send('research/commands', messages.researchCommand.parse(input))
        }
        case 'snapshot':
          return server.send('snapshot?at=' + encodeURIComponent(messages.snapshot.parse(input).at))
        case 'intake':
          return server.send('intake?at=' + encodeURIComponent(messages.intake.parse(input).at))
        case 'trial': {
          const { symbol, at } = messages.trial.parse(input)
          return server.send('trial/' + symbol + '?at=' + encodeURIComponent(at))
        }
        case 'detail': {
          const { symbol, at, period } = messages.detail.parse(input)
          return server.send('detail/' + symbol + '?' + new URLSearchParams({ at, period }))
        }
        case 'alertActivity':
        case 'notices': {
          const { library: name, at } = messages.notices.parse(input)
          const route = op === 'notices' ? 'notices/' : 'alert-activity/'
          return server.send(route + name + '?at=' + encodeURIComponent(at))
        }
        case 'preferences':
          return server.send('preferences/' + library.parse(input))
        case 'save': {
          const { library: name, prefs } = messages.save.parse(input)
          const saved = await server.send('preferences/' + name, prefs, true)
          for (const [contents] of windows) {
            if (contents !== event.sender && !contents.isDestroyed())
              contents.send('stock:preferences', name, saved)
          }
          return saved
        }
        case 'backup':
          return server.send('backup', {})
        case 'load':
          return server.send('load', {})
        case 'loadTick':
          return server.send('load/tick?sequence=' + messages.loadTick.parse(input))
        case 'runs':
          return server.send('runs')
        case 'prepare': {
          const { period, batchId } = messages.prepare.parse(input)
          return server.send('history/' + period + (batchId ? '/' + batchId + '/verify' : ''), {})
        }
        case 'verify':
          return server.send('verify', messages.verify.parse(input))
        case 'sourceCheck':
          return server.send('diagnostics/source?step=' + messages.sourceCheck.parse(input))
        case 'diagnostics':
          return server.send('diagnostics')
        case 'connect': {
          if (!onlyMain(event.sender)) throw new ServiceError('请从主窗口切换后台')
          const parsed = messages.connect.safeParse(input)
          if (!parsed.success) throw new ServiceError('请检查 HTTPS 地址和服务密钥的长度')
          await server.switch(parsed.data)
          for (const [contents] of windows) {
            unsubscribe(contents)
            if (!onlyMain(contents)) BrowserWindow.fromWebContents(contents)?.close()
          }
          setImmediate(() => active?.reload())
          return
        }
        default:
          throw new ServiceError('当前操作不可用')
      }
    }
    try {
      return { ok: true, value: await run() }
    } catch (e) {
      return {
        ok: false,
        reason: e instanceof ServiceError ? e.message : '连接失败，请检查参数、服务状态及证书',
      }
    }
  })
  ipcMain.on('stock:subscribe', (event, input) => {
    if (!trusted(event)) return
    const req = messages.subscribe.safeParse(input)
    if (!req.success) return
    const sender = event.sender
    unsubscribe(sender)
    const { id } = req.data
    const close = subscribe(server, req.data, item => {
      if (!sender.isDestroyed()) sender.send('stock:message', id, item)
    })
    streams.set(sender, { id, close })
  })
  ipcMain.on('stock:unsubscribe', (event, id) => {
    if (trusted(event) && streams.get(event.sender)?.id === id) unsubscribe(event.sender)
  })
  ipcMain.on('stock:window-state', (event, id: unknown, state: unknown) => {
    if (trusted(event)) selections.receive(event.sender, id, state)
  })
  ipcMain.on('stock:display-ready', (event, scale: unknown) => {
    if (trusted(event) && typeof scale === 'number') candidates.get(event.sender)?.(scale)
  })
  ipcMain.on('stock:new', (event, input) => {
    if (!trusted(event) || !onlyMain(event.sender) || windows.size >= 8) return
    const details = messages.window.safeParse(input)
    if (details.success) open(details.data)
  })
  ipcMain.on('stock:publish', (event, input) => {
    if (!trusted(event) || !onlyMain(event.sender)) return
    const next = messages.publish.safeParse(input)
    if (!next.success) return
    for (const [contents, start] of windows)
      if (start && !contents.isDestroyed()) contents.send('stock:cursor', next.data)
  })
}

function restoreMain() {
  if (quitting || !server) return
  backgroundTray?.destroy()
  backgroundTray = undefined
  if (!active) open()
  if (active?.isMinimized()) active.restore()
  if (active) recoverWindow(active)
  active?.focus()
}

async function lastWindowClosed() {
  if (quitting) return
  // A standalone service enforces its own grant. Only the embedded service needs
  // Electron to remain alive. Stop keeping it alive as soon as the work ends.
  const live = await server.ensure(true).catch(() => undefined)
  if (quitting || active) return
  if (live?.location !== 'local' || live.health.research !== 'background') {
    app.quit()
    return
  }
  const icon = app.isPackaged
    ? join(process.resourcesPath, 'guanchao.png')
    : join(app.getAppPath(), 'infrastructure/packaging/guanchao.png')
  try {
    backgroundTray = new Tray(icon)
    backgroundTray.setToolTip('观潮 · 离线研究进行中')
    backgroundTray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '打开观潮', click: restoreMain },
        { label: '退出观潮', role: 'quit' },
      ]),
    )
    backgroundTray.on('click', restoreMain)
  } catch {
    // Minimal Linux sessions can lack a tray. Launching the app again also reopens it.
    backgroundTray?.destroy()
    backgroundTray = undefined
  }
}

if (!independent) app.quit()
else {
  let onLocalExit: (() => void) | undefined
  server = new Authority(join(home, 'local'), () => onLocalExit?.())
  app.on('second-instance', restoreMain)
  app.on('window-all-closed', () => void lastWindowClosed())
  let exited = false
  app.on('before-quit', event => {
    if (exited || !server) return
    event.preventDefault()
    if (quitting) return
    quitting = true
    backgroundTray?.destroy()
    clearInterval(heartbeat)
    for (const contents of streams.keys()) unsubscribe(contents)
    void server.shutdown().finally(() => {
      exited = true
      app.quit()
    })
  })
  void app.whenReady().then(() => {
    if (quitting) return
    session.defaultSession.setPermissionRequestHandler((_w, _p, callback) => callback(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    session.defaultSession.on('will-download', event => event.preventDefault())
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: '观潮',
          submenu: [
            { label: '关闭窗口', role: 'close' },
            { label: '退出观潮', role: 'quit' },
          ],
        },
        {
          label: '编辑',
          submenu: [
            { label: '撤销', role: 'undo' },
            { label: '重做', role: 'redo' },
            { type: 'separator' },
            { label: '剪切', role: 'cut' },
            { label: '复制', role: 'copy' },
            { label: '粘贴', role: 'paste' },
            { label: '全选', role: 'selectAll' },
          ],
        },
        {
          label: '显示',
          submenu: [
            { label: '放大', role: 'zoomIn' },
            { label: '缩小', role: 'zoomOut' },
            { label: '实际大小', role: 'resetZoom' },
            { label: '切换全屏', role: 'togglefullscreen' },
          ],
        },
      ]),
    )
    // A confirmed exit of our own child can overlap its next startup with the
    // normal socket backoff. Remote sessions still wait for their probes.
    let lastRestart = -Infinity
    onLocalExit = () => {
      if (!active || quitting) return
      for (const [contents] of windows)
        if (!contents.isDestroyed()) contents.send('stock:health', false, false)
      online = false
      if (performance.now() - lastRestart >= 1000) {
        lastRestart = performance.now()
        void probe()
      }
    }
    server.activate()
    listen()
    const recoverWindows = () => BrowserWindow.getAllWindows().forEach(recoverWindow)
    screen.on('display-removed', () => {
      recoverWindows()
      outputChange(true)
    })
    screen.on('display-added', () => outputChange(false))
    screen.on('display-metrics-changed', (_event, _display, changes) => {
      if (changes.includes('scaleFactor')) outputChange(false)
      if (changes.some(field => ['workArea', 'bounds', 'scaleFactor', 'rotation'].includes(field)))
        recoverWindows()
    })
    let online = true
    let previous = ''
    let checking = false
    const probe = async () => {
      if (checking || quitting) return
      checking = true
      try {
        const current = await server.ensure(true)
        if (active && current.health.research === 'foreground') {
          await server.send('research/presence/open', {})
        }
        if (!active && current.health.research !== 'background') {
          app.quit()
          return
        }
        if (!online || (previous !== '' && current.health.instance !== previous)) {
          for (const [contents] of windows)
            if (!contents.isDestroyed()) contents.send('stock:health', true, true)
        }
        previous = current.health.instance
        online = true
      } catch {
        if (!active && !quitting) app.quit()
        if (online)
          for (const [contents] of windows)
            if (!contents.isDestroyed()) contents.send('stock:health', false, false)
        online = false
      } finally {
        checking = false
      }
    }
    void probe()
    heartbeat = setInterval(probe, 3500)
    open()
  })
}
