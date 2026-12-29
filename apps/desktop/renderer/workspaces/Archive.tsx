import { ChevronRight } from 'lucide-react'
import { price } from '@stock/charts'
import { useDesktop } from '../stores/session'
import { MarketClock } from './market/Market'
import { Trial } from './review/Trial'
import { Portfolio } from './review/Portfolio'
import { Teams } from './review/Teams'
import './archive.css'

export function Archive() {
  const d = useDesktop()
  const { item, view, at } = d
  if (!item) return <div className="busy">正在核对演示记录…</div>
  const area = view.workspace
  const q = item.quote
  const label = area === 'teams' ? '团队研究' : area === 'experiments' ? '量化实验' : '主模拟账户'
  const records = item.events.filter(event =>
    area === 'accounts'
      ? event.kind === 'order' || event.title === '总监决定暂不买入'
      : area === 'experiments'
        ? event.title === 'B 队策略未过线'
        : event.kind !== 'order',
  )
  const hasResult = records.some(e => e.title === 'B 队策略未过线')
  const studying = item.events.some(e => e.title === 'A、B 开始研究')
  return (
    <div className="archive-flow" key={area + q.symbol}>
      <header className="record-context">
        <strong>{label}</strong>
        <button
          className="record-stock"
          data-testid="headline"
          aria-label={q.name + ' ' + price(q.price) + ' 元，' + at}
          onClick={() => d.side('facts')}
        >
          {q.name} · {price(q.price)}
        </button>
        <button className="record-why" id="why-button" onClick={() => d.side('why')}>
          为什么 <kbd>W</kbd>
        </button>
        <span className="spacer" />
        <div className="quote-context">
          <MarketClock />
        </div>
      </header>
      {area === 'teams' ? (
        <Teams />
      ) : area === 'accounts' ? (
        <Portfolio />
      ) : item.trial ? (
        <Trial key={item.trial.eventId} trial={item.trial} />
      ) : (
        <section className="trial-none">
          <h1>
            {hasResult
              ? 'B 队已完成验证'
              : studying
                ? 'B 队正在验证相似放量'
                : '这个时点还没有可用的实验结果'}
          </h1>
          <p>
            {hasResult
              ? '当前后台只提供验证摘要。可在下方查看记录，使用新版后台可进一步核对曲线和成本。'
              : studying
                ? '验证完成后可核对毛收益、滑点和扣费后的表现。'
                : '仅显示这只证券在当前时点已经披露的实验记录。'}
          </p>
          <button className="link" onClick={() => d.navigate('teams', '量化实验')}>
            查看团队进度
            <ChevronRight size={14} />
          </button>
        </section>
      )}
      {records.length > 0 && (
        <section className="archive-events">
          <h3>{area === 'teams' ? '线索与判断' : area === 'experiments' ? '验证记录' : '委托与决定'}</h3>
          {records.map(e => (
            <button key={e.eventId} onClick={() => d.open('source', { event: e })}>
              <time>{e.time.slice(5)}</time>
              <strong>{e.title}</strong>
              <span>{e.description}</span>
              <ChevronRight size={14} />
            </button>
          ))}
        </section>
      )}
      <p className="archive-footnote">
        截至 {at} · 虚构演示记录，只读。离线研究单独运行，不改写回看内容。
      </p>
    </div>
  )
}
