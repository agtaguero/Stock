import { describe, expect, it } from 'vitest'
import {
  handshake,
  reconnectDelay,
  messages,
  secureOrigin,
  sequenceAction,
  timeOf,
} from '../../apps/desktop/main/protocol'
import type { Health } from '@stock/contracts'

describe('connection boundary', () => {
  it('parses only an HTTPS origin for independent services', () => {
    expect(secureOrigin('https://stock.example.com:9218/')).toBe('https://stock.example.com:9218')
    for (const invalid of [
      'http://host:8080',
      'file:///x',
      'https://name:p@host/',
      'https://host/?secret',
      'https://host/#query',
      'https://host/elsewhere',
      'data:text/html,ok',
    ]) {
      expect(() => secureOrigin(invalid)).toThrow()
    }
  })
  it('rejects protocol, dataset, identity and capability mismatches', () => {
    const instance = 'a'.repeat(32)
    const health: Health = {
      protocol: 1,
      database: 'c'.repeat(32),
      source: 'fixture',
      trading: false,
      ai: false,
      instance,
      dataset: 'demo-20261229-v3',
      version: '1.0.0-alpha.1',
      daily: null,
      minutes: null,
      busy: false,
      subscriptions: 0,
      symbols: 13,
    }
    expect(() => handshake(health, instance)).not.toThrow()
    for (const wrong of [
      { protocol: 2 },
      { dataset: 'future' },
      { dataset: 'demo-20261229-v1' },
      { instance: 'b'.repeat(32) },
      { ai: true },
      { source: 'live' },
    ])
      expect(() => handshake({ ...health, ...wrong } as Health, instance)).toThrow()
  })
  it('keeps the renderer on a strict, bounded set of messages', () => {
    const detail = { symbol: 'DEMO01', at: '09:30:00', period: '1d' }
    expect(messages.detail.safeParse(detail).success).toBe(true)
    for (const wrong of [
      { symbol: 'DEMO14' },
      { at: '09:00:00' },
      { at: '17:20:01' },
      { period: '../escape' },
      { url: '//external' },
    ])
      expect(messages.detail.safeParse({ ...detail, ...wrong }).success).toBe(false)
    expect(messages.verify.safeParse({ kind: 'stress', path: 'secret' }).success).toBe(false)
  })
})

describe('stream continuity', () => {
  it('ignores repeats, resumes gaps, and rebuilds on changed datasets', () => {
    let offset = 0
    const apply: number[] = []
    for (const sequence of [1, 1, 2, 5, 3, 3, 4, 5]) {
      const next = sequenceAction({ sequence: offset, dataset: 'a' }, { sequence, dataset: 'a' })
      if (next === 'apply') {
        offset = sequence
        apply.push(sequence)
      }
    }
    expect(apply).toEqual([1, 2, 3, 4, 5])
    expect(sequenceAction({ dataset: 'a', sequence: 4 }, { dataset: 'b', sequence: 5 })).toBe('reset')
    expect(sequenceAction({ dataset: 'a', sequence: 4 }, { dataset: 'a', sequence: 6 })).toBe('resume')
    expect(timeOf(3779)).toBe('10:32:59')
    expect(timeOf(3780)).toBe('10:33:00')
    expect(timeOf(28200)).toBe('17:20:00')
  })
})

it('limits replay focus to four distinct known securities', () => {
  const request = { dataset: 'demo-20261229-v3', at: '10:32:59', sequence: 3779 }
  function accepts(symbols: string[], period = '1d') {
    return messages.subscribe.safeParse({
      library: 'personal',
      id: 1,
      from: { ...request, focus: { symbols, period } },
    }).success
  }
  expect(accepts(['DEMO01', 'DEMO02', 'DEMO03', 'DEMO04'])).toBe(true)
  expect(accepts(['DEMO01'], 'day')).toBe(true)
  expect(accepts(['DEMO01'], 'future')).toBe(false)
  for (const rejected of [
    [],
    ['DEMO01', 'DEMO01'],
    ['DEMO14'],
    ['DEMO01', 'DEMO02', 'DEMO03', 'DEMO04', 'DEMO05'],
  ])
    expect(accepts(rejected)).toBe(false)
})

it('backs off once the normal restart window has passed', () => {
  const delays = Array.from({ length: 12 }, (_, index) => reconnectDelay(index))
  expect(delays.slice(0, 8).every(ms => ms >= 200 && ms <= 700)).toBe(true)
  expect(delays).toEqual([...delays].sort((a, b) => a - b))
  expect(reconnectDelay(100)).toBe(5000)
})

it('bounds local file bytes and keeps filenames, prompts and addresses out of the bridge', () => {
  expect(messages.dailyPreview.safeParse(new Uint8Array(4 * 1024 * 1024)).success).toBe(true)
  for (const invalid of [
    '',
    new Uint8Array(),
    new Uint8Array(4 * 1024 * 1024 + 1),
    { path: 'file.csv' },
  ])
    expect(messages.dailyPreview.safeParse(invalid).success).toBe(false)
  const one = new Uint8Array([1])
  const full = new Uint8Array(4194304)
  expect(messages.incomeReview.safeParse(full).success).toBe(true)
  for (const raw of [
    new Uint8Array(),
    new Uint8Array(4194305),
    'anything.csv',
    { data: one, path: 'private.csv' },
  ])
    expect(messages.incomeReview.safeParse(raw).success).toBe(false)
  expect(messages.dailyCompareFiles.safeParse([full, full]).success).toBe(true)
  const query = { query: '000001.SZ', kind: 'onlyA', page: 1000 }
  expect(messages.dailyCompareFiles.safeParse([one, one, query]).success).toBe(true)
  for (const patch of [
    { query: '000001.SZ&x' },
    { query: '1234567' },
    { page: 1001 },
    { page: 0 },
    { page: 1.5 },
    { kind: 'equal' },
    { path: 'x.csv' },
  ]) {
    expect(messages.dailyCompareFiles.safeParse([one, one, { ...query, ...patch }]).success).toBe(false)
  }
  for (const value of [
    [one],
    [one, one, one],
    [new Uint8Array(), one],
    [one, 'private.csv'],
    [one, new Uint8Array(4194305)],
    { a: one, b: one, path: 'x.csv' },
  ])
    expect(messages.dailyCompareFiles.safeParse(value).success).toBe(false)
  const cmd = { model: 'example:latest', protocol: 'ollama', enabled: true, port: 11434 }
  expect(messages.localProbe.safeParse(cmd).success).toBe(true)
  for (const invalid of [
    { enabled: 'true' },
    { enabled: false },
    { model: '../external' },
    { port: 80 },
    { port: 65536 },
    { protocol: 'api' },
    { url: 'http://other' },
    { prompt: 'private' },
  ])
    expect(messages.localProbe.safeParse({ ...cmd, ...invalid }).success).toBe(false)
  for (const invalid of [
    { version: 0 },
    { version: 1, query: 'x'.repeat(33) },
    { version: 1, symbol: 'DEMO01' },
    { version: 1, before: '2026-02-29' },
  ])
    expect(messages.dailySeries.safeParse(invalid).success).toBe(false)
})

it('limits intake to a replay clock without caller-defined sources or results', () => {
  expect(messages.intake.parse({ at: '10:33:01' })).toEqual({ at: '10:33:01' })
  for (const payload of [
    { at: '17:20:01' },
    { at: '09:29:59' },
    { at: '10:33:01', source: 'personal' },
    { at: '10:33:01', notes: [] },
  ]) {
    expect(messages.intake.safeParse(payload).success).toBe(false)
  }
})
