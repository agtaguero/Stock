// Optional instrumentation for the isolated synthetic renderer only. Chromium's
// full events stay in memory. Export only numerical durations and relative times.
import assert from 'node:assert/strict'
import { once } from 'node:events'

function startWatching() {
  if (window.frameBudget) throw Error('observer already installed')
  const types = ['longtask', 'long-animation-frame']
  if (!types.every(t => PerformanceObserver.supportedEntryTypes.includes(t)))
    throw Error('missing timing observer')
  const entries = [[], []]
  const observers = types.map((type, i) => {
    const capture = rows => {
      for (const item of rows) entries[i].push([item.startTime, item.duration])
    }
    const observer = new PerformanceObserver(list => capture(list.getEntries()))
    observer.observe({ type })
    return { observer, capture }
  })
  const mark = name => {
    const t = performance.mark(name)
    return { start: t.startTime, wall: Date.now(), origin: performance.timeOrigin }
  }
  const first = mark('StockWatchStart')
  window.frameBudget = () => {
    const last = mark('StockWatchStop')
    for (const { observer, capture } of observers) {
      capture(observer.takeRecords())
      observer.disconnect()
    }
    delete window.frameBudget
    performance.clearMarks('StockWatchStart')
    performance.clearMarks('StockWatchStop')
    return { first, last, entries }
  }
}

function marker(values, name, pid) {
  const hits = values.filter(r => r.name === name && r.pid === pid)
  assert.equal(hits.length, 1, 'missing or duplicate timeline marker')
  return hits[0]
}

const ms = value => Math.round(value * 10) / 10

export function align(clock, stamps, pid, gc, ipc, treeBegin) {
  const begin = marker(stamps, 'StockWatchStart', pid),
    end = marker(stamps, 'StockWatchStop', pid)
  assert.equal(begin.tid, end.tid)
  assert.ok(end.ts > begin.ts)
  const { first, last, entries } = clock
  assert.equal(first.origin, last.origin)
  const drift = ms(last.start - first.start - (end.ts - begin.ts) / 1000)
  const difference = t => ms(t.wall - t.origin - t.start)
  const point = ipc[0].ipc
  const relative = t => ms(first.origin + t - point)
  const events = items =>
    items
      .filter(([at]) => at >= first.start && at <= last.start)
      .map(([at, duration]) => [relative(at), ms(duration)])
      .sort((a, b) => a[0] - b[0])
  const result = {
    sent: ipc.map(r => r.ipc - point),
    treeStart: treeBegin - point,
    begin: relative(first.start),
    end: relative(last.start),
    drift,
    offset: [difference(first), difference(last)],
    tasks: events(entries[0]),
    animation: events(entries[1]),
    minor: [],
    major: [],
  }
  for (const item of gc) {
    if (item.tid !== begin.tid || item.pid !== pid || item.ts < begin.ts || item.ts > end.ts) continue
    const at = relative(first.start + (item.ts - begin.ts) / 1000)
    const events = item.name === 'MinorGC' ? result.minor : result.major
    events.push([at, ms(item.dur / 1000), item.before, item.after])
  }
  for (const list of [result.minor, result.major]) list.sort((a, b) => a[0] - b[0])
  return result
}

export async function observeRenderer(app, page) {
  const pid = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(),
  )
  const client = await page.context().newCDPSession(page)
  const stamps = [],
    gc = []
  const heap = value => (Number.isFinite(value) && value >= 0 ? Math.round(value / 1024) : null)
  client.on('Tracing.dataCollected', ({ value }) => {
    for (const e of value) {
      if (e.pid !== pid) continue
      const { name, tid, ts } = e
      if (name === 'StockWatchStart' || name === 'StockWatchStop') {
        stamps.push({ name, pid, tid, ts })
      } else if ((name === 'MinorGC' || name === 'MajorGC') && e.ph === 'X' && e.dur >= 0) {
        gc.push({
          name,
          pid,
          tid,
          ts,
          dur: e.dur,
          before: heap(e.args?.usedHeapSizeBefore),
          after: heap(e.args?.usedHeapSizeAfter),
        })
      }
    }
  })
  await client.send('Tracing.start', {
    categories: '-*,blink.user_timing,devtools.timeline,v8',
    options: 'record-until-full',
    transferMode: 'ReportEvents',
  })
  await page.evaluate(startWatching)
  return async (ipc, treeBegin) => {
    const clock = await page.evaluate(() => window.frameBudget())
    const signal = AbortSignal.timeout(30000)
    const done = once(client, 'Tracing.tracingComplete', { signal })
    await client.send('Tracing.end')
    const [info] = await done
    await client.detach()
    assert.equal(info.dataLossOccurred, false, 'incomplete timeline')
    return align(clock, stamps, pid, gc, ipc, treeBegin)
  }
}
