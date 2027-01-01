import { demoTimes } from '@stock/contracts'
import type { PilotPage } from '../pilot/navigation'
import type {
  Cursor,
  Detail,
  FocusUpdate,
  Group,
  LinkMode,
  MarketEvent,
  Period,
  Quote,
  Snapshot,
} from '@stock/contracts'

export const sessions = {
  open: '09:30:00',
  mid: '14:32:08',
  close: '17:20:00',
} as const
export const clocks = ['10:32:59', '10:33:00', '10:33:01', '10:33:05'] as const
// Generated from the immutable tape at build time. Arrow navigation needs
// times, never a later event's title, result, or an after-hours HTTP read.
export function adjacentMark(symbol: string, at: string, now: string, direction: number) {
  const positions: Record<string, string[]> = demoTimes
  const timeline = Array.from(
    new Set([sessions.open, ...(positions[symbol] ?? []), now, sessions.close]),
  ).sort()
  return direction < 0 ? timeline.filter(t => t < at).at(-1) : timeline.find(t => t > at)
}

export const periods = [
  ['1d', '分时'],
  ['5d', '五日'],
  ['day', '日 K'],
  ['week', '周 K'],
  ['month', '月 K'],
] as const
export const workspaces = [
  ['market', '看盘'],
  ['teams', '团队'],
  ['experiments', '实验'],
  ['accounts', '账户'],
] as const
export const tabs = [
  ['depth', '盘口'],
  ['facts', '资料'],
  ['why', '为什么'],
] as const

export type Workspace = (typeof workspaces)[number][0]
export type Side = (typeof tabs)[number][0]
export interface View extends Cursor {
  group: number
  workspace: Workspace
  side: Side
  period: Period
  compared: string[]
  trialTab?: 'result' | 'sample' | 'whatif'
}
export const initial: View = {
  workspace: 'market',
  library: 'personal',
  symbol: '',
  at: sessions.mid,
  replay: false,
  group: 0,
  period: '1d',
  compared: [],
  side: 'depth',
}

export const exampleSymbols = ['DEMO01', 'DEMO02', 'DEMO03', 'DEMO04']
export function compareAt(view: View, selection: string[], example: boolean): View {
  const symbol = example ? exampleSymbols[0]! : view.symbol
  const compared = (example ? exampleSymbols : selection).filter(x => x !== symbol)
  return {
    ...view,
    period: '1d',
    symbol,
    compared,
    ...(example ? { at: '14:32:00', replay: false } : {}),
  }
}

export function linkCursor(current: Cursor, source: Cursor, mode: LinkMode): Cursor {
  if (mode === 'follow') return source
  if (mode === 'symbol') return { ...source, symbol: current.symbol || source.symbol }
  return { ...source, at: current.at, replay: current.replay }
}

export function listing(snapshot: Snapshot | null, groups: Group[], index: number) {
  if (!snapshot) return []
  const byId = new Map(snapshot.quotes.map(q => [q.symbol, q]))
  return (groups[index]?.symbols ?? []).map(id => byId.get(id)).filter(q => q !== undefined)
}

export function move(rows: string[], source: number, destination: number) {
  if (
    source === destination ||
    source < 0 ||
    destination < 0 ||
    source >= rows.length ||
    destination >= rows.length
  )
    return rows
  const next = rows.slice()
  next.splice(destination, 0, next.splice(source, 1)[0]!)
  return next
}

export function updateRows(before: Quote[], delta: Quote[]) {
  if (!delta.length) return before
  const updates = new Map(delta.map(q => [q.symbol, q]))
  return before.map(q => updates.get(q.symbol) ?? q)
}

export function detailKey(library: Cursor['library'], snap: Snapshot, symbol: string, period: Period) {
  return [library, snap.dataset, snap.sequence, snap.at, symbol, period].join('|')
}

// An event's public date can differ from the second it became usable.
// Validate both the initial response and every focused stream update.
export function visibleEvent(event: MarketEvent, cutoff: string) {
  return (
    !!event &&
    typeof event.time === 'string' &&
    event.time <= cutoff &&
    (!event.catalogue ||
      (event.catalogue.received <= event.time &&
        event.catalogue.publishedDate <= event.catalogue.received.slice(0, 10)))
  )
}
function validAt(
  detail: Pick<Detail, 'events' | 'financials' | 'trial' | 'orderTrace'>,
  snapshot: Snapshot,
) {
  const cutoff = snapshot.date + ' ' + snapshot.at
  return (
    Array.isArray(detail.events) &&
    detail.events.every(event => visibleEvent(event, cutoff)) &&
    (!detail.trial ||
      detail.events.some(
        event => event.kind === 'research' && event.eventId === detail.trial?.eventId,
      )) &&
    (!detail.orderTrace || detail.events.some(event => event.eventId === detail.orderTrace?.eventId)) &&
    Array.isArray(detail.financials) &&
    detail.financials.every(row => {
      const update = row.correction
      return (
        !update ||
        (update.published <= update.received &&
          update.received <= update.available &&
          update.available <= cutoff)
      )
    })
  )
}

// Only the last interval can still change. Validate the overlap before reusing
// the immutable prefix. A missing base or suspect patch requests a full detail.
export function mergeFocus(
  previous: Detail | undefined,
  update: FocusUpdate,
  snapshot: Snapshot,
): Detail | null {
  const { period, total, recent, ...detail } = update
  const { quote } = detail
  const expected = snapshot.quotes.find(item => item.symbol === quote.symbol)
  if (
    !previous ||
    !expected ||
    previous.quote.symbol !== quote.symbol ||
    expected.price !== quote.price ||
    expected.time !== quote.time ||
    !Number.isSafeInteger(total) ||
    total < previous.bars.length ||
    total > previous.bars.length + 1 ||
    recent.length !== Math.min(2, total) ||
    !validAt(detail, snapshot)
  )
    return null
  const start = total - recent.length
  const prefix = previous.bars.slice(0, start)
  let prior = prefix.at(-1)?.time ?? ''
  for (const [i, bar] of recent.entries()) {
    if (!bar || bar.time <= prior || bar.time > snapshot.date + ' ' + snapshot.at) return null
    const old = previous.bars[start + i]
    if (old && (bar.time < old.time || ((period === '1d' || period === '5d') && old.time !== bar.time)))
      return null
    if (
      old?.complete &&
      (bar.time !== old.time ||
        !bar.complete ||
        old.open !== bar.open ||
        old.high !== bar.high ||
        old.low !== bar.low ||
        old.close !== bar.close ||
        old.average !== bar.average ||
        old.volume !== bar.volume)
    )
      return null
    prior = bar.time
  }
  return { ...detail, bars: [...prefix, ...recent] }
}

export interface Frame {
  snapshot: Snapshot
  data: Detail[]
  period: Period
  cursor: Cursor
  key: string
  missing: string
}
export function frameKey({ library, symbol, at, replay, period, compared }: View) {
  return [library, symbol, at, replay, period, ...compared].join('|')
}

// All tabs, labels and chart layers receive a single confirmed view. Period fallbacks
// change neither the instrument nor the observation time.
export async function loadFrame(
  view: View,
  snapshot: Snapshot,
  getDetail: (symbol: string, at: string, period: Period) => Promise<Detail>,
): Promise<Frame> {
  const { symbol, at } = view
  if (snapshot.at !== at) throw new Error('快照时间不一致，请重新读取')
  if (!symbol) return checkedFrame(view, snapshot, [])
  const period = view.compared.length ? '1d' : view.period
  const ids = [symbol, ...view.compared.filter(id => id !== symbol)]
  const data = await Promise.all(ids.map(id => getDetail(id, at, period)))
  let missing = ''
  if (!data[0]!.bars.length && period !== '1d') {
    const name = period === '5d' ? '五日分时' : (periods.find(([key]) => key === period)?.[1] ?? '')
    missing = '缺少' + name + '数据，保留当前分时'
    data[0] = await getDetail(symbol, at, '1d')
  }
  return checkedFrame(view, snapshot, data, missing)
}

// Both full reads and one-pass incremental presentation use the same guard.
// A failed partial group is never enough to advance a drawing or a report.
export function checkedFrame(view: View, snapshot: Snapshot, data: Detail[], missing = ''): Frame {
  const { symbol, at, replay, library } = view
  const cursor = { symbol, at, replay, library }
  const key = frameKey(view)
  const period = !symbol || view.compared.length ? '1d' : view.period
  const ids = symbol ? [symbol, ...view.compared.filter(id => id !== symbol)] : []
  if (snapshot.at !== at || ids.length !== data.length) throw new Error('快照时间或标的组不一致')
  data.forEach((item, index) => {
    const q = snapshot.quotes.find(q => q.symbol === ids[index])
    if (
      !q ||
      q.symbol !== item.quote.symbol ||
      q.price !== item.quote.price ||
      q.time !== item.quote.time
    ) {
      throw new Error('报价与图表的版本不一致，请重新读取')
    }
    if (
      q.time > at ||
      item.bars.some(row => row.time > snapshot.date + ' ' + at) ||
      !validAt(item, snapshot)
    ) {
      throw new Error('资料超出观察时点，已停止显示')
    }
  })
  return { snapshot, data, period: missing ? '1d' : period, cursor, key, missing }
}

export type Overlay =
  | 'intake'
  | 'pilot'
  | 'quotes'
  | 'quick-delay'
  | 'research'
  | 'search'
  | 'manage'
  | 'appearance'
  | 'clock'
  | 'table'
  | 'indicators'
  | 'compare'
  | 'alerts'
  | 'windows'
  | 'events'
  | 'topic'
  | 'order'
  | 'source'
  | 'summary'
  | 'market'
  | 'tracks'
  | 'workspace'
  | 'diagnostics'
  | 'more'
export interface Layer {
  intakeFocus?: string
  intakeRound?: string
  pilot?: PilotPage
  quoteStart?: 'names' | 'table'
  name: Overlay
  activeRow?: number
  events?: MarketEvent[]
  event?: MarketEvent
  symbol?: string
}
