import type { WebContents } from 'electron'
import type { StartWindow } from '@stock/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WindowStateRequests, sameWindowState } from './windowState'

const state: NonNullable<StartWindow> = {
  cursor: { symbol: 'DEMO01', at: '10:32:59', library: 'demo', replay: true },
  mode: 'time',
}

function page() {
  const send = vi.fn()
  const isDestroyed = vi.fn(() => false)
  return { contents: { send, isDestroyed } as unknown as WebContents, send, isDestroyed }
}

describe('secondary window recall', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('only accepts the response from the requested child with the current request number', async () => {
    const reads = new WindowStateRequests()
    const a = page(),
      b = page()
    const first = reads.read(a.contents)
    expect(reads.read(a.contents)).toBe(first)
    expect(a.send).toHaveBeenCalledTimes(1)
    expect(a.send).toHaveBeenCalledWith('stock:read-window', 1)
    reads.receive(b.contents, 1, null)
    reads.receive(a.contents, 2, null)
    reads.receive(a.contents, 1, state)
    expect(await first).toEqual(state)
    const second = reads.read(a.contents)
    reads.receive(a.contents, 1, state)
    reads.receive(a.contents, 2, null)
    expect(await second).toBeNull()
  })

  it.each([
    null,
    {},
    { ...state, mode: 'invalid' },
    { ...state, cursor: { ...state.cursor, symbol: '' } },
    { ...state, extra: 'unexpected' },
  ])('accepts only a concrete validated cursor', async payload => {
    const p = page(),
      reads = new WindowStateRequests()
    const pending = reads.read(p.contents)
    reads.receive(p.contents, 1, payload)
    expect(await pending).toBeNull()
  })

  it('does not retain subscriptions when a secondary is closed, unresponsive or unavailable', async () => {
    vi.useFakeTimers()
    const p = page(),
      reads = new WindowStateRequests()
    const first = reads.read(p.contents)
    reads.cancel(p.contents)
    expect(await first).toBeNull()
    const second = reads.read(p.contents)
    await vi.advanceTimersByTimeAsync(2501)
    expect(await second).toBeNull()
    p.send.mockImplementationOnce(() => {
      throw new Error('closed')
    })
    expect(await reads.read(p.contents)).toBeNull()
    p.isDestroyed.mockReturnValue(true)
    expect(await reads.read(p.contents)).toBeNull()
    expect(p.send).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('checks the mode, library, replay, symbol and timestamp before replacing a window', () => {
    expect(sameWindowState(state, structuredClone(state))).toBe(true)
    expect(sameWindowState(null, null)).toBe(false)
    expect(sameWindowState(state, { ...state, mode: 'follow' })).toBe(false)
    for (const diff of [
      { symbol: 'DEMO04' },
      { at: '10:33:00' },
      { replay: false },
      { library: 'personal' as const },
    ]) {
      expect(sameWindowState(state, { ...state, cursor: { ...state.cursor, ...diff } })).toBe(false)
    }
  })
})
