import { aShareSymbol, type QuoteFailure, type QuoteIssue } from '@stock/contracts'
import { connectionMessage } from './connection'

export const messages: Record<QuoteIssue, string> = {
  symbol:
    '请填写沪深 A 股的 6 位代码，如 600000 或 000001.SZ。此处暂不支持指数、基金和北交所。查指数日线请打开「指数对照」。',
  clock: '本机时间异常，无法确认接收顺序。请核对系统时间后重试。',
  busy: '上一笔查询还在结束，请稍后重试。',
  limit: '查询过于频繁，请稍后再试。',
  timeout: '行情源响应超时，请检查网络后重试。',
  network: '无法连接行情源，请检查网络、系统时间和代理设置。',
  cancelled: '已取消查询。',
  upstream: '已连上行情源，但这次取数失败。请核对代码，稍后手动重试。',
  unavailable: '行情服务没有返回可用数据。请稍后再试。',
  empty: '这个代码没有行情记录，请核对代码或稍后再试。',
  format: '返回的代码、日期、价格或格式未通过检查，已停止更新。',
}

export function snapshotFailure(reply: QuoteFailure) {
  const hint = reply.issue === 'empty' ? '来源没有提供这只股票的快照。' : messages[reply.issue]
  return connectionMessage(reply, '赢麻了开放平台 · ' + hint)
}

// Never use a free-form field or a pin on another page to form an alternative request.
export function homeSnapshotAllowed(codes: readonly string[] | undefined, symbol: string) {
  return !!symbol && aShareSymbol(symbol) === symbol && !!codes?.includes(symbol)
}
