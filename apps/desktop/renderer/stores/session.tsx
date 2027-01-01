import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { api } from '@stock/client'
import type { LocalMode } from '../local/LocalPanel'
import { ARCHIVE, OPEN, seconds, stamp } from '@stock/charts'
import type { Indicator } from '@stock/charts'
import type { Cursor, Group, Library, LinkMode, Preferences } from '@stock/contracts'
import { useFeed } from './useFeed'
import { adjacentMark, compareAt, initial, linkCursor, listing, sessions } from './selection'
import type { Layer, Overlay, Side, View, Workspace } from './selection'

type Theme = 'light' | 'dark' | 'system'
function subscribeToViewport(notify: () => void) {
  window.addEventListener('resize', notify)
  return () => window.removeEventListener('resize', notify)
}

// Chromium can commit the native size before it delivers resize. Read the same
// breakpoints on navigation and on resize, without rerendering for every pixel.
function viewportLayout(text: number) {
  const width = window.innerWidth
  if (width < (text === 130 ? 1000 : 760)) return 'compact'
  return width < (text === 130 ? 1500 : 1240) ? 'narrow' : 'wide'
}

const scrollAreas = [
  '#main',
  '.archive-flow',
  '.inspector .info-scroll',
  '.search-results',
  '.watch-scroll',
] as const
function readingPosition() {
  return scrollAreas.map(selector => document.querySelector(selector)?.scrollTop ?? null)
}
type ReadingPosition = ReturnType<typeof readingPosition>
type HistoryItem = {
  scroll: ReadingPosition
  view: View
  focus: string
  drawer: boolean
  label: string
  query?: string
  brief?: boolean
  sources?: Layer[]
}
const defaultAppearance = { theme: 'light' as Theme, text: 100, reduced: false }
const settingsKey = 'stock.desktop.appearance.v1'
function appearance() {
  try {
    const data = JSON.parse(localStorage.getItem(settingsKey) || '{}')
    return {
      theme: (['dark', 'light', 'system'].includes(data.theme) ? data.theme : 'light') as Theme,
      text: data.text === 130 ? 130 : 100,
      reduced: data.reduced === true,
    }
  } catch {
    return defaultAppearance
  }
}

let focusGeneration = 0
export function focusAt(
  id: string,
  fallback = 'workspace-search',
  scroll?: ReadingPosition,
  onlyIfLost = false,
) {
  const generation = ++focusGeneration
  const previous = document.activeElement
  const started = performance.now()
  function restore() {
    if (generation !== focusGeneration) return
    // Native dialogs normally restore focus synchronously. A replay can replace
    // the trigger, but a fallback must never steal a subsequent Tab or click.
    if (onlyIfLost && document.activeElement !== previous && document.activeElement !== document.body)
      return
    const target = document.getElementById(id)
    if (
      ((id && !target) || (scroll && document.querySelector('#main .busy'))) &&
      performance.now() - started < 750
    ) {
      if (previous === document.activeElement || document.activeElement === document.body)
        requestAnimationFrame(restore)
      return
    }
    const el = target ?? document.getElementById(fallback)
    el?.focus({ preventScroll: true })
    if (scroll)
      scrollAreas.forEach((selector, i) => {
        const node = document.querySelector(selector)
        const top = scroll[i]
        if (node && top != null) node.scrollTop = top
      })
    else el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  requestAnimationFrame(restore)
}

function activeId() {
  return document.activeElement?.id || ''
}

export function openLocal(code = '', mode: LocalMode = 'day') {
  window.dispatchEvent(new CustomEvent('stock:settings', { detail: { section: 'local', code, mode } }))
}

export function openSettings() {
  window.dispatchEvent(new Event('stock:settings'))
}

export function useSession() {
  const [view, setView] = useState<View>(initial)
  const [config, configure] = useState(appearance)
  const [systemDark, dark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const [prefs, setPrefs] = useState<Preferences | null>(null)
  const [failure, setFailure] = useState(false)
  const [loading, setLoading] = useState(0)
  const [windows, setWindows] = useState<LinkMode | null | undefined>(undefined)
  const [message, show] = useState('')
  const [saving, setSaving] = useState(false)
  const [nowAt, setNow] = useState<string>(sessions.mid)
  const [layers, setLayers] = useState<Layer[]>([])
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [ahead, setAhead] = useState<HistoryItem[]>([])
  const [drawer, setDrawer] = useState(false)
  const [hideBoth, setHideBoth] = useState(false)
  const [hideRight, setHideRight] = useState(false)
  const [indicators, setIndicators] = useState<Indicator[]>(['average', 'volume'])
  const [highlight, setHighlight] = useState('')
  const [query, setQuery] = useState('')
  const [leftOpen, setLeftOpen] = useState(false)
  const toastTimer = useRef<number | undefined>(undefined)
  const lastMain = useRef<Cursor | null>(null)
  const lastLibrary = useRef<Library | null>(null)
  const prefsVersion = useRef(0)
  const lockSave = useRef(false)
  const whyReturn = useRef<{ id: string; side: Side; scroll: ReadingPosition } | null>(null)
  const beforeReplay = useRef<HistoryItem | null>(null)
  const layout = useSyncExternalStore(subscribeToViewport, () => viewportLayout(config.text))
  const compact = layout === 'compact'
  const narrow = layout !== 'wide'
  const comparing = view.workspace === 'market' && view.compared.length > 0
  const collapsed = hideRight || narrow || comparing
  const theme = view.replay
    ? 'replay'
    : config.theme === 'system'
      ? systemDark
        ? 'dark'
        : 'light'
      : config.theme
  const notify = useCallback((text: string, duration = 2400) => {
    show(text)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => show(''), duration)
  }, [])
  const scaleNotice = useCallback(
    (value: number) => notify('共同尺度已调整为 ±' + value + '%', 2000),
    [notify],
  )
  const update = useCallback((patch: Partial<View>) => setView(old => ({ ...old, ...patch })), [])
  const onTick = useCallback((at: string) => {
    setView(old => (old.replay ? old : { ...old, at }))
    setNow(at)
  }, [])
  const ready = !!prefs && lastLibrary.current === view.library
  const feed = useFeed(view, ready, onTick)
  const { snapshot, frame } = feed
  const data = frame?.data ?? []
  const item = data[0]
  const quotes = snapshot?.quotes ?? []
  const groups = ready ? prefs.groups : []
  const rows = listing(snapshot, groups, view.group)
  const current = item?.quote ?? quotes.find(q => q.symbol === view.symbol)
  const at = frame?.snapshot.at ?? view.at
  const observation: Cursor = { symbol: view.symbol, at, replay: view.replay, library: view.library }

  const previousObservation = useRef({ library: view.library, replay: view.replay, at })
  useLayoutEffect(() => {
    const before = previousObservation.current
    if (before.library !== view.library || before.replay !== view.replay || at < before.at) {
      window.dispatchEvent(new Event('stock:contextchange'))
    }
    previousObservation.current = { library: view.library, replay: view.replay, at }
  }, [view.library, view.replay, at])

  useInsertionEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.dataset.motion = config.reduced ? 'reduced' : 'normal'
    root.style.fontSize = config.text === 130 ? '16.9px' : '13px'
    try {
      localStorage.setItem(settingsKey, JSON.stringify(config))
    } catch {
      /* ephemeral profile */
    }
  }, [theme, config])

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const change = () => dark(media.matches)
    media.addEventListener('change', change)
    return () => {
      media.removeEventListener('change', change)
      window.clearTimeout(toastTimer.current)
    }
  }, [])
  useEffect(() => {
    if (!collapsed) setDrawer(false)
  }, [collapsed])

  useEffect(() => {
    let alive = true
    if (windows !== undefined) return
    api
      .initialWindow()
      .then(child => {
        if (!alive) return
        if (child) {
          lastMain.current = child.cursor
          update(child.cursor)
          if (!child.cursor.replay) setNow(child.cursor.at)
        }
        setWindows(child?.mode ?? null)
      })
      .catch(() => {
        if (alive) setFailure(true)
      })
    return () => {
      alive = false
    }
  }, [windows, loading, update])

  const library = view.library
  useEffect(() => {
    if (windows === undefined) return
    const epoch = ++prefsVersion.current
    setFailure(false)
    setPrefs(null)
    api
      .preferences(library)
      .then(saved => {
        if (epoch !== prefsVersion.current) return
        lastLibrary.current = library
        setPrefs(saved)
        setView(old => {
          const group = Math.min(old.group, Math.max(0, saved.groups.length - 1))
          return { ...old, group, symbol: old.symbol || saved.groups[group]?.symbols[0] || '' }
        })
      })
      .catch(() => {
        if (epoch === prefsVersion.current) setFailure(true)
      })
    return () => {
      ++prefsVersion.current
    }
  }, [library, loading, windows === undefined])

  useEffect(
    () =>
      window.guanchao.onPreferences((source, fresh) => {
        if (source !== library || source !== lastLibrary.current) return
        setPrefs(current => (current && current.revision < fresh.revision ? fresh : current))
        setView(old => (old.group < fresh.groups.length ? old : { ...old, group: 0 }))
      }),
    [library],
  )
  useEffect(() => {
    if (windows === null && frame) api.publish(frame.cursor)
  }, [windows, frame])
  useEffect(() => {
    if (!windows) return
    return api.onCursor(next => {
      const old = lastMain.current
      const newSubject =
        old?.library !== next.library || (windows !== 'symbol' && old.symbol !== next.symbol)
      const newMode = windows !== 'time' && old?.replay !== next.replay
      lastMain.current = next
      setView(old => ({ ...old, ...linkCursor(old, next, windows), compared: [] }))
      if (windows !== 'time' && !next.replay) setNow(next.at)
      if (!newSubject && !newMode) return
      setLayers([])
      setHistory([])
      beforeReplay.current = null
    })
  }, [windows])

  function changeLink(link: LinkMode) {
    if (!windows) {
      api.newWindow(observation, link)
      return
    }
    const master = lastMain.current
    if (master) update(linkCursor(view, master, link))
    setWindows(link)
  }

  async function save(next: Partial<Preferences>): Promise<boolean> {
    if (!prefs || lockSave.current || lastLibrary.current !== library || view.replay) return false
    const version = prefsVersion.current
    lockSave.current = true
    setSaving(true)
    try {
      const saved = await api.save(library, { ...prefs, ...next })
      if (version !== prefsVersion.current) return false
      setPrefs(current => (current && current.revision > saved.revision ? current : saved))
      return true
    } catch {
      if (version === prefsVersion.current) {
        notify('未能保存，正在重新读取后台记录')
        setLoading(v => v + 1)
      }
      return false
    } finally {
      lockSave.current = false
      setSaving(false)
    }
  }

  function select(symbol: string, focus = false) {
    setHighlight('')
    const compared = view.compared.includes(symbol)
      ? view.compared.map(id => (id === symbol ? view.symbol : id))
      : view.compared
    update({ symbol, compared, period: feed.frame?.period ?? view.period })
    if (focus) focusAt('watch-' + symbol, 'why-button')
  }
  function chooseGroup(i: number) {
    const selected = groups[i]?.symbols
    if (!selected) return
    update({
      group: i,
      symbol: selected.includes(view.symbol) ? view.symbol : (selected[0] ?? ''),
      compared: [],
    })
  }
  async function setGroups(next: Group[], group = view.group, symbol = view.symbol) {
    if (!(await save({ groups: next }))) return false
    update({ group, symbol })
    return true
  }
  async function star(symbol: string, group = view.group) {
    const here = groups[group]
    if (!here) return false
    const added = !here.symbols.includes(symbol)
    const next = groups.map((g, i) =>
      i !== group
        ? g
        : { ...g, symbols: added ? [...g.symbols, symbol] : g.symbols.filter(id => id !== symbol) },
    )
    if (await setGroups(next)) {
      notify(added ? '已加入「' + here.name + '」' : '已从「' + here.name + '」移除')
      return true
    }
    return false
  }
  function open(name: Overlay, opts: Omit<Layer, 'name'> = {}) {
    setLayers(old => [...old, { name, ...opts }])
  }
  function close() {
    if (layers.length === 1 && layers[0].name === 'intake')
      focusAt('team-origin', 'workspace-search', undefined, true)
    if (layers.length === 1 && layers[0].name === 'summary') focusAt('team-brief')
    if (layers.length === 1 && layers[0].name === 'source' && !layers[0].event) focusAt('facts-source')
    setLayers(old => old.slice(0, -1))
  }
  function clear() {
    setLayers([])
  }

  function record(label: string, focus = activeId()): HistoryItem {
    return {
      label,
      scroll: readingPosition(),
      focus,
      view,
      drawer,
      query: layers.some(layer => layer.name === 'search') ? query : undefined,
      brief: layers.at(-1)?.name === 'summary',
      sources: layers.at(-1)?.name === 'source' ? layers : undefined,
    }
  }
  function remember(label: string, focus?: string) {
    setHistory(old => [...old.slice(-23), record(label, focus)])
    setAhead([])
  }
  function navigate(target: Workspace, label = '原工作区', focus?: string) {
    if (target !== view.workspace || layers.length) remember(label, focus)
    clear()
    setDrawer(false)
    setLeftOpen(false)
    whyReturn.current = null
    update({ workspace: target, trialTab: 'result' })
  }
  function restore(target: HistoryItem) {
    setView(target.view)
    setDrawer(target.drawer)
    setLayers([])
    if (target.sources) setLayers(target.sources)
    else if (target.brief) open('summary')
    else if (target.query !== undefined) {
      setQuery(target.query)
      const index = /^search-row-(\d+)$/.exec(target.focus)
      open('search', { activeRow: index ? Number(index[1]) : 0 })
    }
    focusAt(target.focus, 'watch-' + target.view.symbol, target.scroll)
  }
  function back() {
    const previous = history.at(-1)
    if (!previous) return
    setHistory(old => old.slice(0, -1))
    setAhead(old => [...old, record('后退')])
    feed.pause()
    restore(previous)
  }
  function forward() {
    const target = ahead.at(-1)
    if (!target) return
    setAhead(old => old.slice(0, -1))
    setHistory(old => [...old, record('前进')])
    feed.pause()
    restore(target)
  }
  function side(tab: Side) {
    if (tab === 'why' && view.side !== 'why')
      whyReturn.current = { id: activeId(), side: view.side, scroll: readingPosition() }
    if (tab !== 'why') whyReturn.current = null
    update({ side: tab })
    const needsDrawer = viewportLayout(config.text) !== 'wide' || comparing
    if (!needsDrawer && hideRight) setHideRight(false)
    setDrawer(needsDrawer)
  }
  function dismissInfo() {
    const point = whyReturn.current
    if (point) {
      update({ side: point.side })
      whyReturn.current = null
      focusAt(point.id, 'why-button', point.scroll)
    }
    setDrawer(false)
  }
  function jump(at: string, origin = '看盘', panel: Side = 'why', within = false, returnTo?: string) {
    if (windows) {
      notify('副窗时刻由主窗与锁定方式决定')
      return
    }
    if (!view.replay) beforeReplay.current = record(origin, returnTo || activeId() || 'time-display')
    feed.pause()
    clear()
    setHighlight('')
    setLeftOpen(false)
    if (within) {
      update({ at, replay: true, side: panel })
      if (!view.replay && !returnTo) focusAt('replay-clock')
      return
    }
    setDrawer(false)
    update({ at, replay: true, workspace: 'market', compared: [], period: '1d', side: panel })
    if (panel === 'facts') side(panel)
    if (!view.replay && !(panel === 'facts' && viewportLayout(config.text) !== 'wide'))
      focusAt('replay-clock')
  }
  function setScene(at: string) {
    feed.pause()
    setNow(at)
    clear()
    setHighlight('')
    beforeReplay.current = null
    update({ at, replay: false, compared: [] })
  }
  function present() {
    setScene(nowAt)
    setHistory(old => old.filter(h => !h.view.replay))
    setAhead([])
  }
  function exitReplay() {
    const target = beforeReplay.current
    if (!target) {
      present()
      return
    }
    clear()
    setHistory(old => old.filter(h => !h.view.replay))
    setAhead([])
    beforeReplay.current = null
    feed.pause()
    restore(target)
  }
  function seek(at: string) {
    const panel = view.replay || view.workspace !== 'market' || view.compared.length ? view.side : 'why'
    jump(at, '时间轴', panel, true)
  }
  function step(direction: number, event: boolean, second = false) {
    if (windows) return
    if (!event) {
      const value = Math.max(OPEN, Math.min(ARCHIVE, seconds(view.at) + direction * (second ? 1 : 60)))
      seek(stamp(value))
      return
    }
    const target = adjacentMark(view.symbol, view.at, nowAt, direction)
    if (target) seek(target)
    else notify('这个方向没有可定位的时刻')
  }
  function changeLibrary(library: Library, example?: Workspace) {
    feed.pause()
    clear()
    setHistory([])
    setAhead([])
    setDrawer(false)
    setLeftOpen(false)
    setHideRight(false)
    setHideBoth(false)
    beforeReplay.current = null
    whyReturn.current = null
    const at = example ? sessions.close : sessions.mid
    setNow(at)
    setView(
      example
        ? {
            ...initial,
            library,
            workspace: example,
            at,
            symbol: example === 'accounts' ? 'DEMO03' : 'DEMO01',
          }
        : { ...initial, library },
    )
    if (library === view.library) setLoading(n => n + 1)
  }
  function retry() {
    setFailure(false)
    if (!ready) setLoading(n => n + 1)
    else feed.retry()
  }
  const compare = data.length > 1
  function selectComparison(symbols: string[], example = false) {
    feed.pause()
    clear()
    setHighlight('')
    if (!symbols.length) {
      if (history.at(-1)?.label === '比较前') back()
      else update({ compared: [] })
      return
    }
    if (!view.compared.length) {
      remember('比较前', 'compare')
      whyReturn.current = null
    }
    setView(compareAt(view, symbols, example))
  }
  function escape() {
    if (layers.length) close()
    else if (leftOpen) setLeftOpen(false)
    else if (drawer || (whyReturn.current && view.side === 'why' && !view.replay)) dismissInfo()
    else if (highlight) setHighlight('')
    else if (view.compared.length) selectComparison([])
    else if (view.replay && !windows) exitReplay()
    else if (history.length) back()
  }

  return {
    at,
    snapshot,
    library,
    changeLibrary,
    feed,
    ready,
    item,
    current,
    data,
    compare,
    quotes,
    groups,
    rows,
    prefs,
    message,
    config,
    configure,
    theme,
    compact,
    narrow,
    collapsed,
    view,
    update,
    windows,
    changeLink,
    saving,
    save,
    failure,
    retry,
    drawer,
    setDrawer,
    hideBoth,
    setHideBoth,
    hideRight,
    setHideRight,
    leftOpen,
    setLeftOpen,
    indicators,
    setIndicators,
    scaleNotice,
    highlight,
    setHighlight,
    notify,
    query,
    setQuery,
    layers,
    open,
    close,
    clear,
    history,
    ahead,
    back,
    forward,
    remember,
    navigate,
    side,
    dismissInfo,
    star,
    select,
    setGroups,
    chooseGroup,
    jump,
    seek,
    step,
    setScene,
    present,
    exitReplay,
    escape,
    origin: beforeReplay.current?.label ?? '来源',
    selectComparison,
  }
}

export type Desktop = ReturnType<typeof useSession>
export const DesktopContext = createContext<Desktop | null>(null)
export function useDesktop() {
  const value = useContext(DesktopContext)
  if (!value) throw new Error('观潮工作区未初始化')
  return value
}
