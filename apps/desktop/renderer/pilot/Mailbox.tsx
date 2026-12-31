import { LockKeyhole, Mail, Smartphone } from 'lucide-react'
import type { PilotStatus } from '@stock/contracts'
import { channels } from './formatting'
import './mailbox.css'

type Boxes = PilotStatus['mailboxes']
type Box = Boxes[number]
const labels = {
  idle: '等待新一轮',
  inactive: '本轮停发',
  next: '下轮生效',
  queued: '仅排队',
  accepted: '已受理',
  unknown: '结果未知',
  failed: '未送达',
  expired: '已过期',
  revoked: '已撤权',
  superseded: '已被取代',
  invalid: '暂不能核对',
  ready: '已确认送达',
}
const why = {
  idle: '开始一轮演练后，按本轮回执查看。',
  inactive: '该渠道未订阅 B 队的委托提醒。',
  next: '本轮开始后才建立的订阅，不显示此前的提醒。',
  queued: '委托提醒还在排队，不能用预告代替送达。',
  accepted: '测试服务商已受理，还没有送达凭据。',
  unknown: '等回执核实后再查看，不重复投递。',
  failed: '本次投递失败，未生成送达预览。',
  expired: '计划已失效，旧操作提醒只保留在事件记录中。',
  revoked: '已取消订阅，不再展示旧消息。',
  superseded: '委托已有更新，不再展示旧提示。',
  invalid: '订阅、事件或回执未能对应，暂不显示正文。',
  ready: '',
}
function Example({ box }: { box: Box }) {
  const { channel, mode, state, preview } = box
  const phone = channel === 'phone'
  const Icon = phone ? Smartphone : Mail
  const name = channels[channel] + (phone ? '简讯' : '通知')
  return (
    <article aria-label={name} data-mode={channel} className="mail-preview">
      <div className="mail-caption">
        <Icon size={16} aria-hidden />
        <b>{name}</b>
        <span>
          {labels[state]}
          {preview ? ' · ' + preview.confirmedAt : ''}
        </span>
      </div>
      {preview && state === 'ready' && mode === 'team' ? (
        <>
          <div className="mail-copy">
            <strong>{preview.subject}</strong>
            <p>{preview.body}</p>
          </div>
          <small>
            事件 {preview.eventId} · 第 {preview.version} 版
            {preview.original ? ' · 更正 ' + preview.original : ''}
          </small>
        </>
      ) : (
        <p className="pilot-hint">
          {mode === 'risk-only' ? '仅保留 TEST19 的风险与退出提醒，不能接收委托或更正。' : why[state]}
        </p>
      )}
    </article>
  )
}

export function Mailbox({ boxes, busy, open }: { boxes: Boxes; busy: boolean; open: () => void }) {
  const checked =
    !busy && boxes.length === 2 && boxes[0].channel === 'phone' && boxes[1].channel === 'email'
  return (
    <section className="pilot-mail" aria-label="本轮消息预览">
      <div className="mail-blurb">
        <LockKeyhole size={14} aria-hidden />
        <span>仅本机演练 · 隐藏持仓、数量和金额 · 无真实收件人</span>
      </div>
      {checked ? (
        <>
          {boxes.map(box => (
            <Example box={box} key={box.channel} />
          ))}
          <div className="mail-out">
            <span>只看最新事件。预览不证明已读，不触发发送。委托计时仍以原委托送达为准。</span>
            <button type="button" className="link" onClick={open}>
              查看最新事件依据
            </button>
          </div>
        </>
      ) : (
        <p className="pilot-hint" role="status">
          当前回执尚未核对，暂不显示正文。
        </p>
      )}
    </section>
  )
}
