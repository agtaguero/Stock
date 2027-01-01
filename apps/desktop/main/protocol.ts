import { z } from 'zod'
import type { Health } from '@stock/contracts'

export const protocol = 1
export const library = z.enum(['demo', 'personal'])
export const clock = z.string().regex(/^(?:(?:09:[3-5]\d|1[0-6]:[0-5]\d|17:[01]\d):[0-5]\d|17:20:00)$/)
const symbol = z.string().regex(/^DEMO(?:0[1-9]|1[0-3])$/)
const period = z.enum(['1d', '5d', 'day', 'week', 'month'])
const cursor = z.strictObject({
  at: clock,
  library,
  replay: z.boolean(),
  symbol: z.union([symbol, z.literal('')]),
})
const batch = z.enum(['day', 'minute'])
const identifier = z.string().regex(/^[a-f0-9]{64}$/)
const operation = z.string().regex(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
const permissions = z.strictObject({
  research: z.boolean(),
  send: z.boolean(),
  background: z.boolean(),
  pay: z.boolean(),
  search: z.boolean(),
  writeTools: z.boolean(),
  trade: z.boolean(),
})
const ticket = z.string().regex(/^[a-f0-9]{32}$/)
const fileBytes = z
  .instanceof(Uint8Array)
  .refine(data => data.length > 0 && data.length <= 4 * 1024 * 1024)
const localTime = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?\+08:00$/)
const fileQuery = z.strictObject({
  query: z
    .string()
    .max(9)
    .regex(/^(?:[0-9]{0,6}|[0-9]{6}\.(?:SH|SZ|BJ))$/),
  kind: z.enum(['different', 'incomplete', 'onlyA', 'onlyB', 'conflict']),
  page: z.int().min(1).max(1000),
})
const pilotIntent = { operation, database: ticket, scope: ticket, revision: z.int().nonnegative() }
const channel = z.enum(['phone', 'email'])
export const messages = {
  incomeReview: fileBytes,
  dailyAsOf: z.strictObject({
    version: z.int().positive(),
    symbol: z.string().regex(/^[0-9]{6}\.(SH|SZ|BJ)$/),
    start: z.iso.date(),
    end: z.iso.date(),
    knownAt: localTime.nullish(),
  }),
  dailyQuoteEvidence: fileBytes,
  dailyQuoteFreshness: fileBytes,
  dailyJointClocks: z.tuple([fileBytes, fileBytes]),
  dailyQuotePairs: z.tuple([fileBytes, fileBytes, localTime.optional()]),
  dailyPreview: fileBytes,
  dailyReviewPage: z.tuple([ticket, fileQuery]),
  dailyEndReview: ticket,
  dailyCompareFiles: z.tuple([fileBytes, fileBytes, fileQuery.optional()]),
  dailyCommit: z.strictObject({ ticket, fileSha: identifier }),
  dailyDiscard: ticket,
  dailyEditions: z.int().positive().optional(),
  dailySeries: z.strictObject({
    version: z.int().positive(),
    query: z.string().max(32).optional(),
    symbol: z
      .string()
      .regex(/^[0-9]{6}\.(?:SH|SZ|BJ)$/)
      .optional(),
    before: z.iso.date().optional(),
  }),
  localProbe: z.strictObject({
    mode: z.enum(['extract', 'locate', 'aliases']).optional(),
    protocol: z.enum(['llamacpp', 'ollama']),
    model: z
      .string()
      .max(128)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?$/),
    port: z.int().min(1024).max(65535),
    enabled: z.literal(true),
  }),
  pilotAt: z.int().positive(),
  pilotArchive: z.int().positive().optional(),
  pilotCommand: z.discriminatedUnion('action', [
    z.strictObject({
      ...pilotIntent,
      action: z.literal('run'),
      provider: z.enum(['openai', 'deepseek', 'qwen']),
      scenario: z.enum([
        'normal',
        'no_key',
        'quota',
        'tool_denied',
        'stopped',
        'revoked',
        'duplicate',
        'timeout',
      ]),
    }),
    z.strictObject({
      ...pilotIntent,
      action: z.enum(['subscribe', 'unsubscribe', 'retain', 'forget']),
      team: z.enum(['A', 'B', 'C', 'D', 'main']),
      channel,
    }),
    z.strictObject({
      ...pilotIntent,
      action: z.enum(['accept', 'confirm', 'fail', 'unknown', 'retry']),
      channel,
    }),
    z.strictObject({
      ...pilotIntent,
      action: z.enum(['start', 'play', 'settle', 'expire', 'correct', 'stop_all']),
    }),
  ]),
  research: z.strictObject({ operation: operation.optional(), plan: z.int().positive().optional() }),
  researchCommand: z
    .strictObject({
      operation,
      database: z.string().regex(/^[a-f0-9]{32}$/),
      location: z.enum(['local', 'server']),
      revision: z.int().nonnegative(),
      action: z.enum(['save', 'start', 'pause', 'resume', 'stop', 'revoke', 'reconcile']),
      options: z
        .strictObject({
          permissions,
          recipient: z.enum(['fixture', 'subscription', 'api', 'independent']),
          scenario: z.enum(['normal', 'limited', 'startup', 'unknown', 'partial', 'mismatch']),
          budgetFen: z.int().min(0).max(15000),
          minutes: z.int().min(1).max(1440),
        })
        .optional(),
      permission: permissions.keyof().optional(),
    })
    .refine(
      c =>
        ['start', 'save'].includes(c.action) === !!c.options &&
        (c.action === 'revoke' || !c.permission) &&
        (!c.options?.budgetFen || c.options.permissions.pay),
    ),
  publish: cursor,
  sourceCheck: z.int().min(0).max(13),
  loadTick: z.int().min(1).max(600),
  window: z.strictObject({ cursor, mode: z.enum(['follow', 'symbol', 'time']) }),
  recallWindow: z.int().positive(),
  adaptWindow: z.strictObject({
    cursor,
    mode: z.enum(['follow', 'symbol', 'time']),
    scale: z.number().positive().max(16),
  }),
  notices: z.strictObject({ library, at: clock }),
  snapshot: z.strictObject({ at: clock }),
  intake: z.strictObject({ at: clock }),
  trial: z.strictObject({ symbol, at: clock }),
  detail: z.strictObject({ symbol, at: clock, period }),
  subscribe: z.strictObject({
    from: z.strictObject({
      dataset: z.string().min(1).max(100),
      at: clock,
      sequence: z.int().min(0).max(28200),
      focus: z
        .strictObject({
          symbols: z
            .array(symbol)
            .min(1)
            .max(4)
            .refine(ids => new Set(ids).size === ids.length),
          period,
        })
        .optional(),
    }),
    library,
    id: z.int().positive(),
  }),
  connect: z
    .strictObject({
      url: z.string().min(1).max(2048),
      token: z.string().regex(/^[!-~]{32,512}$/),
      remember: z.boolean(),
    })
    .nullable(),
  save: z.strictObject({
    library,
    prefs: z.strictObject({
      revision: z.int().nonnegative(),
      groups: z
        .array(
          z.strictObject({ name: z.string().trim().min(1).max(30), symbols: z.array(symbol).max(5000) }),
        )
        .min(1)
        .max(50),
      alerts: z
        .array(
          z.strictObject({
            id: z.string().min(1).max(100),
            symbol,
            metric: z.enum(['price', 'volume', 'change']),
            direction: z.enum(['above', 'below']),
            value: z.number(),
            enabled: z.boolean(),
            once: z.boolean().optional(),
          }),
        )
        .max(200),
    }),
  }),
  prepare: z.strictObject({ period: batch, batchId: identifier.optional() }),
  verify: z.strictObject({
    kind: z.enum(['fixture', 'stress', 'history', 'minute']),
    batchId: identifier.nullish(),
    symbol: symbol.optional(),
  }),
}
export type Subscription = z.infer<typeof messages.subscribe>
export type Connect = z.infer<typeof messages.connect>

export class ServiceError extends Error {}
export function secureOrigin(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new ServiceError('请输入完整的 HTTPS 服务地址')
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new ServiceError('独立后台仅允许 HTTPS 域名和端口，不能包含凭据、路径或参数')
  }
  return url.origin
}

export function handshake(health: Health, expected?: string) {
  if (
    health.protocol !== protocol ||
    health.source !== 'fixture' ||
    health.trading !== false ||
    health.ai !== false ||
    !/^[a-f0-9]{32}$/.test(health.instance) ||
    !/^[a-f0-9]{32}$/.test(health.database) ||
    (expected && health.instance !== expected) ||
    health.dataset !== 'demo-20261229-v3'
  ) {
    throw new ServiceError('后台协议、实例或数据集不匹配，请检查版本')
  }
}

// The replay clock waits a full second after a successful handshake. Probe
// the user's own service briefly during startup, then back off on long outages.
export function reconnectDelay(attempt: number) {
  return [200, 210, 215, 225, 400, 500, 600, 700, 1000, 2000, 4000][attempt] ?? 5000
}

// Returns the action before any update is displayed or used for a test alert.
export function sequenceAction(
  current: { dataset: string; sequence: number },
  next: { dataset: string; sequence: number },
) {
  if (current.dataset !== next.dataset || !Number.isSafeInteger(next.sequence)) return 'reset'
  if (next.sequence <= current.sequence) return 'duplicate'
  return next.sequence === current.sequence + 1 ? 'apply' : 'resume'
}
export function timeOf(sequence: number) {
  const seconds = 9 * 3600 + 30 * 60 + sequence
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(x => String(x).padStart(2, '0'))
    .join(':')
}
