import { useState } from 'react'
import { Clock3, LockKeyhole, LockKeyholeOpen, MessageSquareText, History } from 'lucide-react'
import { Sheet } from '@stock/ui'
import { seconds, stamp } from '@stock/charts'
import type { Intake, TeamPosition } from '@stock/contracts'
import './opinions.css'

const mandate = { A: '基本面', B: '量化交易', C: '自主综合', D: '创新实验室' }
const provider = { openai: 'OpenAI', deepseek: 'DeepSeek', qwen: '通义千问' }
const verdict = { observe: '继续观察', test: '值得验证', object: '明确反对', raise: '建议加仓' }
const progress = {
  sealed: '已封存',
  writing: '尚未提交',
  absent: '未研究',
  missed: '缺报',
  published: '已拆开',
}
const hm = (time: string) => time.slice(0, 5)
const percent = (bp: number) => String(bp / 100)

function RecordCard({ row, deadline }: { row: TeamPosition; deadline: string }) {
  const { team, manager, channel, status, view, submitted, late, rule } = row
  return (
    <section className="opinion-card" aria-label={team + ' 队意见'} data-team={team} data-state={status}>
      <header>
        <b>{team}</b>
        <div>
          <strong>{mandate[team]}</strong>
          {manager && channel && (
            <span>
              任期 {manager} · {provider[channel]}
            </span>
          )}
        </div>
        <strong>{view ? verdict[view.stance] : progress[status]}</strong>
        {submitted && <time>{hm(submitted)} 提交</time>}
      </header>
      {view ? (
        <dl>
          {(
            [
              ['依据', view.basis],
              ['来源', view.evidence],
              [
                '反证',
                (row.challenge
                  ? provider[row.challenge.channel] + ' · ' + hm(row.challenge.at) + ' 登记。'
                  : '') + view.counter,
              ],
              [
                '目标',
                view.requestedBp === null
                  ? view.intent
                  : '拟议 ' + percent(view.requestedBp) + '% · ' + view.intent,
              ],
              ['期限', view.horizon],
              ['失效', view.invalidated],
              ['复核', view.nextReview],
            ] as const
          ).map(([term, body]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{body}</dd>
            </div>
          ))}
          {view.requestedBp !== null && (
            <div className="opinion-rule">
              <dt>规则</dt>
              <dd>
                {rule ? (
                  <>
                    {hm(rule.at)} 检查 · 单只 {percent(rule.limitBp)}% 上限。
                    {rule.excessBp > 0
                      ? '超出 ' + percent(rule.excessBp) + ' 个百分点，整笔退回。'
                      : '通过这一项，仍不能下单。'}
                  </>
                ) : (
                  '未见事前检查，不能采用。'
                )}
              </dd>
            </div>
          )}
        </dl>
      ) : (
        <p>
          {status === 'missed'
            ? late
              ? hm(late) + ' 迟交，材料另存，本轮仍记缺报。'
              : '截止前未交，不推断赞成或反对。'
            : status === 'absent'
              ? '未参与本题，不计缺报。'
              : status === 'sealed'
                ? '意见和反证已封存，' + hm(deadline) + ' 统一拆开。'
                : '尚无回执，截止前不展示草稿。'}
        </p>
      )}
    </section>
  )
}

interface Props {
  data: Intake
  initial: string
  close: () => void
  replay: (topic: string, at: string) => void
}

export function TeamOpinions({ data, initial, close, replay }: Props) {
  const [topic, pick] = useState(initial)
  const r = data.rounds.find(t => t.topic === topic)
  if (!r) return null
  const task = (id: string) => data.tasks.find(t => t.key === id)!
  const opened = r.deadline <= data.at
  const count = r.positions.filter(p => p.submitted).length
  const active = r.positions.filter(p => p.status !== 'absent').length
  const remaining = seconds(r.deadline) - seconds(data.at)
  const duration = seconds(r.deadline) - seconds(r.frozen)
  const rewind = stamp(seconds(r.deadline) - 15 * 60)
  const checked = r.positions.find(p => p.rule)?.rule?.at
  const order = [...r.positions].sort(
    (a, b) => Number(a.status === 'absent') - Number(b.status === 'absent'),
  )
  return (
    <Sheet className="opinion-sheet" title="四队独立意见" onClose={close}>
      <div className="opinion-nav">
        <div role="group" aria-label="已冻结的课题">
          {data.rounds.map(t => (
            <button
              className="button"
              key={t.topic}
              data-first={topic === t.topic ? true : undefined}
              aria-pressed={t.topic === topic}
              onClick={() => pick(t.topic)}
            >
              {task(t.topic).company}
            </button>
          ))}
        </div>
        <span>演示档案 · 12 月 29 日 {data.at} 上海时间 · 未调用模型</span>
      </div>
      <div className="opinion-heading">
        <h3>
          {task(topic).company}，{topic === 'HC' ? '要不要再加仓' : task(topic).question}？
        </h3>
        <span>
          {opened ? <LockKeyholeOpen size={17} aria-hidden /> : <LockKeyhole size={17} aria-hidden />}
          {opened
            ? '已拆开'
            : remaining % 60
              ? '还有 ' + remaining + ' 秒拆开'
              : '还有 ' + remaining / 60 + ' 分钟拆开'}
        </span>
      </div>
      <div className="opinion-track">
        <span>{hm(r.frozen)} 冻结材料</span>
        <span>
          {active} 队参与 · {count} 队按时提交
        </span>
        <span>{hm(r.deadline)} 截止</span>
        <div aria-hidden>
          <i style={{ width: 100 * (1 - Math.max(0, remaining) / duration) + '%' }} />
        </div>
      </div>
      <div className="opinion-replay">
        <span>
          {opened
            ? '只比较截止前的独立意见。迟交与后续讨论不改写本轮。'
            : '各队独立登记反证。截止前，你、总监和其他队都看不到意见。'}
        </span>
        <div>
          {data.at > rewind && (
            <button className="link" onClick={() => replay(topic, rewind)}>
              <History size={14} aria-hidden />
              回到 {hm(rewind)}
            </button>
          )}
          {data.at !== r.deadline && (
            <button className="link" onClick={() => replay(topic, r.deadline)}>
              <Clock3 size={14} aria-hidden />
              {opened ? '回到' : '跳到'} {hm(r.deadline)} 拆开时
            </button>
          )}
          {checked && (
            <button className="link" onClick={() => replay(topic, checked)}>
              回到 {hm(checked)} 检查时
            </button>
          )}
          {data.at < '17:20:00' && (
            <button className="link" onClick={() => replay(topic, '17:20:00')}>
              看 17:20 归档
            </button>
          )}
        </div>
      </div>
      <div className="opinion-grid">
        {order.map(p => (
          <RecordCard key={p.team} row={p} deadline={r.deadline} />
        ))}
      </div>
      {opened && (
        <div className="opinion-after">
          {r.memos.length === 0 && <p>已到截止时刻，尚无总监判断。</p>}
          {r.memos.map((m, i) => (
            <section key={i}>
              <strong>
                {m.kind === 'director' ? (
                  <Clock3 size={14} aria-hidden />
                ) : (
                  <MessageSquareText size={14} aria-hidden />
                )}
                {hm(m.at)} {m.kind === 'director' ? '总监判断' : '后续讨论'}
              </strong>
              <p>{m.message}</p>
            </section>
          ))}
        </div>
      )}
      <p className="opinion-foot">
        {topic === 'CY' && data.at >= '15:20:00'
          ? '15:20 公开的是策略验证结果。经理的独立意见在 16:20 一起拆开。'
          : ''}{' '}
        所有仓位均为演示试算，不能下单。
      </p>
    </Sheet>
  )
}
