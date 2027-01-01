// Numeric subset of one stripped usage object. No model, transport or fee state.
export const providers = ['openai', 'deepseek', 'qwen'] as const
export type Provider = (typeof providers)[number]
export const limit = 4096
export type Counts = {
  incoming: number
  outgoing: number
  total: number
  read: number | null
  write: number | null
  ordinary: number | null
  short: number | null
  long: number | null
  missed: number | null
  reasoning: number | null
  safety: number | null
}
export type Result = Counts | 'format' | 'total' | 'cache' | 'output'

type Values = { [key: string]: number | Values }
function requireField(ok: unknown): asserts ok {
  if (!ok) throw Error('format')
}
// Parse only the counters and exact unescaped field names. JSON.parse alone
// would silently discard repeated keys and turn 0.0, -0 and 0e1 into zero.
function objectFrom(data: Uint8Array): Values {
  requireField(data.length > 0 && data.length <= limit)
  const source = new TextDecoder('utf-8', { fatal: true }).decode(data)
  let index = 0
  function peek() {
    while (/[ \t\n\r]/.test(source.charAt(index))) index++
    return source.charAt(index)
  }
  function take(mark: string) {
    requireField(peek() === mark)
    index++
  }
  function read(level: number): Values {
    requireField(level <= 3)
    take('{')
    const values: Values = Object.create(null)
    for (;;) {
      take('"')
      const key = /^[a-z][a-z_0-9]{0,49}"/.exec(source.slice(index))?.[0].slice(0, -1)
      requireField(key && !Object.hasOwn(values, key))
      index += key.length + 1
      take(':')
      if (peek() === '{') values[key] = read(level + 1)
      else {
        const num = /^(?:0|[1-9]\d{0,9})/.exec(source.slice(index))?.[0]
        requireField(num && Number(num) <= 1000000000)
        values[key] = Number(num)
        index += num.length
      }
      if (peek() === '}') break
      take(',')
    }
    take('}')
    return values
  }
  const obj = read(1)
  requireField(!peek())
  return obj
}
const optional = (record: Values, name: string) => {
  const value = record[name]
  if (value === undefined) return null
  requireField(typeof value === 'number')
  return value
}
const number = (record: Values, name: string) => {
  const value = optional(record, name)
  requireField(value !== null)
  return value
}
const allow = (v: Values, names: string[]) => {
  requireField(Object.keys(v).every(k => names.includes(k)))
}
function section(parent: Values, key: string, names: string[]): Values {
  const raw = parent[key]
  if (raw === undefined) return Object.create(null)
  requireField(typeof raw === 'object')
  allow(raw, names)
  return raw
}

export function inspect(provider: Provider, data: Uint8Array): Result {
  try {
    requireField(providers.includes(provider))
    const raw = objectFrom(data)
    const open = provider === 'openai',
      deep = provider === 'deepseek'
    const inp = open ? 'input_tokens' : 'prompt_tokens',
      out = open ? 'output_tokens' : 'completion_tokens'
    const hit = 'prompt_cache_hit_tokens',
      miss = 'prompt_cache_miss_tokens'
    const inputDetails = inp + '_details',
      outputDetails = out + '_details'
    allow(raw, [inp, out, inputDetails, outputDetails, 'total_tokens', ...(deep ? [hit, miss] : [])])
    const incoming = number(raw, inp),
      outgoing = number(raw, out),
      total = number(raw, 'total_tokens')
    const fields = section(raw, inputDetails, [
      'cached_tokens',
      ...(deep
        ? []
        : open
          ? ['cache_write_tokens', 'cache_write_tokens_details']
          : ['cache_creation_input_tokens']),
    ])
    const extra = section(
      raw,
      outputDetails,
      deep ? ['reasoning_tokens', 'safety_tokens'] : ['reasoning_tokens'],
    )
    const reasoning = optional(extra, 'reasoning_tokens'),
      safety = optional(extra, 'safety_tokens')
    const cached = optional(fields, 'cached_tokens')
    const read = deep ? number(raw, hit) : cached
    const missed = deep ? number(raw, miss) : null
    const write = optional(fields, open ? 'cache_write_tokens' : 'cache_creation_input_tokens')
    let short = null,
      long = null
    if (open && Object.hasOwn(fields, 'cache_write_tokens_details')) {
      const group = section(fields, 'cache_write_tokens_details', ['ttl_30m_tokens', 'ttl_12h_tokens'])
      short = number(group, 'ttl_30m_tokens')
      long = number(group, 'ttl_12h_tokens')
      requireField(write !== null)
    }

    if (total - incoming !== outgoing) return 'total'
    if ((safety ?? 0) > outgoing || (reasoning ?? 0) > outgoing) return 'output'
    if (missed !== null && (incoming - missed !== read || (cached !== null && cached !== read)))
      return 'cache'
    if (short !== null && long !== null && short + long !== write) return 'cache'
    if ((write ?? 0) > incoming - (read ?? 0)) return 'cache'
    const ordinary = read === null || write === null ? null : incoming - write - read
    return { incoming, outgoing, total, read, write, ordinary, short, long, missed, reasoning, safety }
  } catch {
    return 'format'
  }
}
