import { expect, it } from 'vitest'
import cross from '../../../../tests/performance/fixtures/cloud-meter.json'
import { inspect, limit, type Provider } from './cloudMeter'
const encode = (s: string) => new TextEncoder().encode(s)
const use = (p: Provider, o: unknown) => inspect(p, encode(JSON.stringify(o)))
it('matches 34 independently checked cases, including withheld values, changes of order and BOM', () => {
  expect(cross).toHaveLength(34)
  for (const { provider, input, expect: want } of cross) {
    const p = provider as Provider
    const body = JSON.stringify(Object.fromEntries(Object.entries(input).reverse()), null, 2)
    expect(inspect(p, encode(body))).toEqual(want)
    expect(inspect(p, encode('\ufeff' + body))).toEqual(want)
    expect(inspect(p, encode(body.padEnd(limit)))).toEqual(want)
    expect(inspect(p, encode(body.padEnd(limit + 1)))).toBe('format')
  }
})
it('accepts unsigned decimal integers only, with no escaped names, extra input or duplicates', () => {
  const s = '{"prompt_tokens":1,"completion_tokens":0,"total_tokens":1}'
  const head = s.slice(0, -2)
  const zero = s.replaceAll(':1', ':0')
  const actual = (x: string) => inspect('qwen', encode(x))
  expect(actual(s)).toMatchObject({ total: 1, read: null })
  expect(actual(zero)).toMatchObject({ total: 0, incoming: 0, outgoing: 0, read: null })
  expect(actual(s.replaceAll(':1', ':1000000000'))).toMatchObject({ total: 1000000000 })
  for (const value of [
    '-0',
    '1.0',
    '1e0',
    'true',
    'false',
    'null',
    '[]',
    '[1]',
    '{}',
    '01',
    '+1',
    '1.00',
    '1000000001',
    '"1"',
    '1,"total_tokens":1',
  ])
    expect(actual(head + value + '}')).toBe('format')
  for (const text of [
    s + s,
    s.replace('p', '\\u0070'),
    '\ufeff\ufeff' + s,
    s + '\u0000',
    '['.repeat(1800) + ']'.repeat(1800),
    s.slice(0, -1) + ',"prompt_tokens_details":{"cached_tokens":1,"cached_tokens":1}}',
    s.slice(0, -1) + ',"prompt_tokens_details":{}}',
    s.slice(0, -1) + ',"extra":1}',
    s.slice(0, -1) + ',"unknown":{"id":0}}',
    '{"usage":' + s + '}',
  ])
    expect(actual(text)).toBe('format')
  expect(inspect('openai', new Uint8Array([255]))).toBe('format')
  expect(inspect('other' as Provider, encode(s))).toBe('format')
})
it('separates cache hits, creation and input, even when a category is zero', () => {
  let tested = 0
  for (let n = 0; n <= 12; n++)
    for (let read = 0; read <= 12; read++)
      for (let write = 0; write <= 12; write++) {
        const total = { prompt_tokens: n, completion_tokens: 0, total_tokens: n }
        const v = use('qwen', {
          ...total,
          prompt_tokens_details: { cached_tokens: read, cache_creation_input_tokens: write },
        })
        const hit = use('deepseek', {
          ...total,
          prompt_cache_hit_tokens: read,
          prompt_cache_miss_tokens: write,
        })
        const reference = n >= read + write ? n - read - write : 'cache'
        if ((typeof v === 'string' ? v : v.ordinary) !== reference) throw Error('qwen')
        if ((typeof hit === 'string' ? hit : hit.missed) !== (n === read + write ? write : 'cache'))
          throw Error('deepseek')
        const details = { cached_tokens: read, cache_write_tokens: write }
        const open = (d: object) =>
          use('openai', { input_tokens: n, output_tokens: 0, total_tokens: n, input_tokens_details: d })
        const r = open(details)
        if ((typeof r === 'string' ? r : r.ordinary) !== reference) throw Error('openai')
        tested += 3
        for (let short = 0; short < 3; short++)
          for (let long = 0; long < 3; long++) {
            const m = open({
              ...details,
              cache_write_tokens_details: { ttl_30m_tokens: short, ttl_12h_tokens: long },
            })
            if (
              (typeof m === 'string' ? m : m.ordinary) !== (short + long === write ? reference : 'cache')
            )
              throw Error('duration')
            tested++
          }
      }
  expect(tested).toBe(26364)
})
