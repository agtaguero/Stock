import { ArrowUpRight, ChevronRight, History, FlaskConical } from 'lucide-react'
import { useDesktop } from '../stores/session'
import { workspaces } from '../stores/selection'
import { QuoteHeader } from './market/Market'
import './archive.css'

// The market archive remains point-in-time. The separate rehearsal never edits its events.
export function Archive() {
  const d = useDesktop()
  const { item, view, at } = d
  if (!item) return <div className="busy">正在核对演示记录…</div>
  const area = view.workspace
  const title = workspaces.find(w => w[0] === area)?.[1]
  const order = item.events.some(e => e.kind === 'order')
  const study = item.events.some(e => e.kind === 'research')
  const bad = item.events.some(e => e.title === 'B 队策略未过线')
  const decision = item.events.some(e => e.title === '总监决定暂不买入')
  const arrived = item.events.some(e => e.title === '提醒送到总监')
  const topic = item.quote.symbol === 'DEMO02' && study
  const record = item.events.filter(e =>
    area === 'accounts'
      ? e.kind === 'order' || e.title === '总监决定暂不买入'
      : area === 'experiments'
        ? e.title === 'B 队策略未过线'
        : true,
  )
  const label = area === 'teams' ? '团队轨道' : area === 'experiments' ? '实验依据' : '主模拟账户'
  const headline =
    area === 'experiments'
      ? bad
        ? '扣费后 4.2%，落后基准 0.8 个百分点'
        : '这个时点还没有可用的实验结果'
      : area === 'accounts'
        ? order
          ? item.reason
          : decision
            ? '策略未过线，有效目标为 0'
            : '没有这只股票的委托'
        : topic
          ? 'A 队在核实提价对订单的影响'
          : order
            ? '截至此时没有团队研究记录'
            : item.reason
  return (
    <div className="archive-flow">
      <QuoteHeader item={item} />
      <section className="archive-heading">
        <div>
          <strong>{label}</strong>
          <span>演示记录 · 截至 {at}</span>
        </div>
        <h1>{headline}</h1>
        {area === 'experiments' && bad && (
          <>
            <p>{item.evidence[0]}</p>
            <dl className="cost-summary">
              {[
                ['毛收益', '5.6%'],
                ['扣费后', '4.2%'],
                ['同期基准', '5.0%'],
              ].map(([n, v]) => (
                <div key={n}>
                  <dt>{n}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <button className="link" id="review-replay" onClick={() => d.jump('10:33:01', 'B 队复盘')}>
              <History size={14} />
              回到 10:33:01
            </button>
          </>
        )}
        {area === 'teams' && (
          <div className="archive-controls">
            {!d.windows && (
              <button className="button primary" onClick={() => d.open('research')}>
                <FlaskConical size={14} />
                研究后台
              </button>
            )}
            <button id="team-brief" className="button" onClick={() => d.open('summary')}>
              查看当日简报 <ChevronRight size={14} />
            </button>
          </div>
        )}
        {topic && area === 'teams' && (
          <button className="link" onClick={() => d.open('topic')}>
            看这项研究 <ArrowUpRight size={14} />
          </button>
        )}
        {area === 'accounts' && order && (
          <button className="link" onClick={() => d.open('order')}>
            查看委托 <ArrowUpRight size={14} />
          </button>
        )}
        {area === 'accounts' && decision && <p>策略尚未取得主账户资格，没有这笔模拟委托。</p>}
      </section>
      {record.length > 0 && (
        <section className="archive-events">
          <h3>{area === 'teams' ? '线索与判断' : '时间记录'}</h3>
          {record.map(e => (
            <button key={e.time} onClick={() => d.open('source', { event: e })}>
              <time>{e.time.slice(5)}</time>
              <strong>{e.title}</strong>
              <span>{e.description}</span>
              <ChevronRight size={14} />
            </button>
          ))}
          {arrived && area === 'teams' && !d.windows && (
            <button className="link" id="team-replay" onClick={() => d.jump('10:33:01', '线索')}>
              <History size={14} /> 回到提醒送达时 <ChevronRight size={14} />
            </button>
          )}
        </section>
      )}
      <p className="archive-footnote">
        {title} · 本页为当时的只读演示记录。离线研究单独运行，不改写回看内容。
      </p>
    </div>
  )
}
