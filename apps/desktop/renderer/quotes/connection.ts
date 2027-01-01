import type { QuoteConnection, QuoteFailure } from '@stock/contracts'

const reasons: Record<QuoteConnection, string> = {
  offline: '系统报告网络已断开。恢复连接后可手动重试。',
  dns: '未能解析服务地址。请检查 DNS 和网络连接。',
  proxy: '代理或隧道连接失败。请检查系统代理设置。',
  certificate: '证书校验未通过。请核对系统时间和网络环境。',
  disconnected: '连接在收到响应前中断。网络稳定后可手动重试。',
  unreachable: '未能建立连接。请核对网络，稍后手动重试。',
  'before-response': '未收到可用响应，无法确定原因。请检查网络或稍后手动重试。',
  reading: '已收到响应头，读取正文时中断。本次未更新。',
  'start-timeout': '等待响应超时。请检查网络后手动重试。',
  'read-timeout': '已收到响应头，读取正文超时。本次未更新。',
  denied: '服务拒绝了本次访问，请确认该接口是否可用。',
  service: '服务端出错，没有返回可用数据。稍后可手动重试。',
}

export function connectionMessage(error: QuoteFailure, fallback: string) {
  const info = error.connection
  if (!info || !Object.hasOwn(reasons, info.reason)) return fallback
  const name =
    info.source === 'ashareapi'
      ? 'A股数据 API'
      : info.source === 'tickflow'
        ? 'TickFlow'
        : info.source === 'moneytree'
          ? '发财树'
          : info.source === 'wmshare'
            ? '赢麻了开放平台'
            : null
  return name ? name + ' · ' + reasons[info.reason] : fallback
}
