import { ChevronRight, FlaskConical, History } from 'lucide-react'
import { OPEN, ARCHIVE, seconds } from '@stock/charts'
import { useDesktop } from '../../stores/session'
import { teamLanes } from './teams'
import './teams.css'

const coordinate = (time: string) =>
  (100 * (Math.max(OPEN, seconds(time.slice(-8))) - OPEN)) / (ARCHIVE - OPEN)

export function Teams() {
  const d = useDesktop()
  const item = d.item!
  const lanes = teamLanes(item)
  const decision = item.events.find(e => e.title === '总监决定暂不买入')
  const delivery = item.events.find(e => e.title === '提醒送到总监')
  const topic = item.quote.symbol === 'DEMO02' && lanes[0]?.record
  const count = lanes.filter(row => row.record).length
  const title = topic
    ? '提价能否传导到新订单？'
    : decision
      ? '总监决定暂不买入'
      : item.trial
        ? 'B 队验证未过线，等待总监决定'
        : item.quote.symbol === 'DEMO01'
          ? item.reason
          : '这只股票暂无团队研究记录'
  const now = coordinate(d.at)
  return (
    <section className="team-desk" aria-label="四队独立研究">
      <div className="team-title">
        <h1>{title}</h1>
        <div className="archive-controls">
          {!d.windows && d.view.library === 'demo' && (
            <button
              id="team-origin"
              className="button"
              onClick={() => {
                d.feed.pause()
                d.open('intake')
              }}
            >
              从哪里来
              <ChevronRight size={14} />
            </button>
          )}
          <button id="team-brief" className="button" onClick={() => d.open('summary')}>
            查看当日简报
            <ChevronRight size={14} />
          </button>
          {!d.windows && (
            <button className="button primary" onClick={() => d.open('research')}>
              <FlaskConical size={14} />
              研究后台
            </button>
          )}
        </div>
      </div>
      <p>
        {count
          ? count + ' 队参与。研究进度和总监的决定分别记录。'
          : '没有提交记录时，不推断团队的意见。'}{' '}
        研究后台的离线演练单独保存。
      </p>
      <div className="team-axis">
        <span>团队</span>
        <div>
          {['09:30', '11:30', '13:30', '15:30', '17:20'].map(label => (
            <span key={label}>{label}</span>
          ))}
        </div>
        <span>当前状态</span>
      </div>
      <div className="team-list">
        {lanes.map(row => {
          const start = row.started?.time
          const left = start && start.startsWith(d.snapshot!.date) ? coordinate(start) : 0
          const end = row.outcome ? coordinate(row.outcome.time) : now
          const content = (
            <>
              <div className="lane-id">
                <b>{row.letter}</b>
                {row.label}
              </div>
              <div className="lane-study">
                <span>{row.task || '没有这只股票的课题'}</span>
                <div className="lane-line" aria-hidden>
                  <i className="lane-now" style={{ left: now + '%' }} />
                  {start && (
                    <i
                      className="lane-time"
                      style={{ left: left + '%', width: Math.max(0, end - left) + '%' }}
                    />
                  )}
                  {row.outcome && <i className="lane-finish" style={{ left: end + '%' }} />}
                </div>
                {row.started ? (
                  <small>
                    {left === 0 && !row.started.time.startsWith(d.snapshot!.date)
                      ? row.started.time.slice(5, 10) + ' 立题'
                      : row.started.time.slice(-8) + ' 开始'}
                    {row.outcome ? '　·　' + row.outcome.time.slice(-8) + ' 完成验证' : ''}
                  </small>
                ) : row.record ? (
                  <small>{row.record.time.slice(-8)} 接到任务</small>
                ) : null}
              </div>
              <div className={'lane-state' + (row.outcome ? ' down' : '')}>
                {row.state}
                {row.record && <ChevronRight size={14} />}
              </div>
            </>
          )
          return row.record ? (
            <button
              className="team-lane"
              key={row.letter}
              onClick={() => d.open('source', { event: row.record })}
            >
              {content}
            </button>
          ) : (
            <div className="team-lane idle" key={row.letter}>
              {content}
            </div>
          )
        })}
      </div>
      <div className="team-close">
        <strong>总监</strong>
        <div>
          {decision ? (
            <>
              <b>{decision.time.slice(-8)}　暂不买入</b>
              <p>{decision.description}</p>
            </>
          ) : topic ? (
            <p>12 月 23 日立题，等待客户反馈和新订单。</p>
          ) : (
            <p>
              {!delivery
                ? '截至此时没有这只股票的决定。'
                : !count
                  ? '提醒刚送到，尚未分派。'
                  : '等待独立判断，尚未作出决定。'}
            </p>
          )}
          {delivery && <p>合同已经签署。订单能否解释成交变化，仍需结合交付和后续表现核实。</p>}
        </div>
      </div>
      <div className="archive-controls team-links">
        {delivery && !d.windows && (
          <button id="team-replay" className="link" onClick={() => d.jump('10:33:01', '线索')}>
            <History size={14} />
            回到提醒送达时
          </button>
        )}
        {topic && (
          <button className="link" onClick={() => d.open('topic')}>
            看这项研究
            <ChevronRight size={14} />
          </button>
        )}
        {item.trial && (
          <button className="link" onClick={() => d.navigate('experiments', '团队研究')}>
            查看 B 队验证
            <ChevronRight size={14} />
          </button>
        )}
        {delivery && !d.windows && d.at >= '15:52:00' && (
          <button
            className="link"
            id="team-seals"
            onClick={() => {
              d.feed.pause()
              d.open('intake', { intakeRound: 'CY' })
            }}
          >
            四队独立意见 <ChevronRight size={14} />
          </button>
        )}
      </div>
    </section>
  )
}
