import { useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import type { ImpactLimits } from '@stock/contracts'
import { rate } from './formatting'

const tasks = [
  ['B 队 · 原式', '六笔虚构成交与 14 项边界'],
  ['D 队 · 改动假设', '小盘附加从 34 改到 38 个基点'],
  ['地址空间', '上限 256 MiB，申请 512 MiB'],
  ['运行时限', '等待 1 秒，计时器设为 250 毫秒'],
  ['系统调用', '尝试读取自身进程号'],
] as const

const notice = {
  verified: '复算一致',
  memory: '申请被拒',
  timeout: '超时终止',
  denied: '越界终止',
  skipped: '跳过',
  unavailable: '环境不支持',
  invalid: '结果不符',
  supervisor: '启动或复核超时',
  exit: '异常退出',
} satisfies Record<ImpactLimits['outcomes'][number], string>

const mean = (values: number[]) => rate(values.reduce((a, b) => a + b, 0) / values.length)

export default function LimitsReview({ stopped }: { stopped: boolean }) {
  const [check, set] = useState<ImpactLimits | 'busy' | 'failed' | null>(null)
  const report = typeof check === 'object' ? check : null
  const busy = check === 'busy'
  const ready = report?.state === 'verified'
  const run = async () => {
    if (busy || stopped) return
    set('busy')
    try {
      set(await window.guanchao.impactLimits())
    } catch {
      set('failed')
    }
  }
  return (
    <section aria-label="固定工具运行限制" className="impact-limits">
      <div className="impact-sample">
        <h3>仅核对本机 · Linux x86_64</h3>
        <p>
          依次启动五个独立进程。只读内置样例，不接收代码或文件，不联网。任一项失败就停止，结果只在本页显示。
        </p>
        <div className="impact-actions">
          <button type="button" className="button" onClick={run} disabled={stopped || busy}>
            <ClipboardCheck size={16} aria-hidden />
            {busy ? '核对中…' : '核对本机运行限制'}
          </button>
          <span role="status" aria-atomic>
            {stopped
              ? '工具已停用，本次不能再核对'
              : busy
                ? '请稍候，最多约 45 秒'
                : check === 'failed'
                  ? '未取得结果，请检查本机后台是否空闲'
                  : ready
                    ? '五项符合预期 · 临时许可已撤回'
                    : report
                      ? '核对未完成 · 未授予试算许可'
                      : '尚未运行'}
          </span>
        </div>
      </div>
      <dl aria-label="本机复核结果">
        {tasks.map(([name, description], i) => {
          const state = report?.outcomes[i]
          const values = i === 0 ? report?.b : i === 1 ? report?.d : null
          return (
            <div key={name}>
              <dt>
                <b>{name}</b>
                <small>{description}</small>
              </dt>
              <dd>
                {state ? notice[state] : '—'}
                {!!values?.length && <small>均值 {mean(values)}</small>}
              </dd>
            </div>
          )
        })}
      </dl>
      <p>
        {ready && '停用后再开临时库，原队列已撤销，新申请仍被拦截。'}
        这次检查只覆盖内置的成交冲击估算工具，不会启用自定义程序、云端调用或交易。
      </p>
    </section>
  )
}
