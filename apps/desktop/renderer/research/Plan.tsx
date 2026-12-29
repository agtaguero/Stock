import { CalendarClock, FileCheck2, HardDrive, Info, LockKeyhole, Server } from 'lucide-react'
import type { ResearchOptions, ResearchStatus } from '@stock/contracts'
import { clock, permissions, recipients, scenarios, yuan, type Permission } from './model'

export function Plan({
  data,
  options,
  change,
  locked,
  revoke,
}: {
  data: ResearchStatus
  options: ResearchOptions
  change: (options: ResearchOptions) => void
  locked: boolean
  revoke?: (name: Permission) => void
}) {
  const { permissions: grants, recipient, minutes, budgetFen, scenario } = options
  const local = data.location === 'local'
  const location = local ? '本机后台' : '独立 Linux 后台'
  const preview = recipient !== 'fixture'
  const balance = data.balance
  const available = Math.max(
    0,
    budgetFen - balance.settledFen - balance.reservedFen - balance.sentFen - balance.unknownFen,
  )
  const pending = permissions.filter(([key]) => grants[key]).length
  const expires = new Date(new Date(data.confirmed).valueOf() + minutes * 60000).toLocaleString(
    'zh-CN',
    {
      hour12: false,
      timeZone: 'Asia/Shanghai',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    },
  )
  function toggle(name: Permission) {
    const value = !grants[name]
    change({
      ...options,
      permissions: { ...grants, [name]: value },
      budgetFen: name === 'pay' && !value ? 0 : budgetFen,
    })
  }
  return (
    <div className="rs-plan">
      <section>
        <div className="rs-subhead">
          <h3>本次授权</h3>
          <span>已选 {pending} / 7</span>
        </div>
        <div className="rs-switches">
          {permissions.map(([name, title, details]) => (
            <div key={name}>
              <label className="rs-switch">
                <span>
                  <strong>{title}</strong>
                  <small>{details}</small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={title}
                  checked={grants[name]}
                  disabled={locked}
                  onChange={() => toggle(name)}
                />
              </label>
              {locked && grants[name] && revoke && (
                <button className="link" aria-label={'撤回' + title} onClick={() => revoke(name)}>
                  撤回
                </button>
              )}
            </div>
          ))}
        </div>
        <p className="rs-note">
          <LockKeyhole size={14} /> 仅在这台后台生效。登录、只保存和切换页面都不会启动任务。
        </p>
      </section>
      <div className="rs-setup">
        <section className="rs-sample">
          <div>
            <FileCheck2 size={16} />
            <b>青禾制造</b>
            <span>DEMO05 · 虚构</span>
          </div>
          <p>同一份三季报送达三次，随后发布更正。A 队只立一个课题，收到更正后复查一次。</p>
          <div className="rs-scope">
            {local ? <HardDrive size={14} /> : <Server size={14} />} {location}
            <span>资料库 {data.database.slice(0, 8)}</span>
          </div>
        </section>
        <label className="rs-field">
          演练场景
          <select
            disabled={locked}
            value={scenario}
            onChange={e =>
              change({ ...options, scenario: e.target.value as ResearchOptions['scenario'] })
            }
          >
            {Object.entries(scenarios).map(([id, name]) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="rs-field">
          接收方
          <select
            disabled={locked}
            value={recipient}
            onChange={e =>
              change({ ...options, recipient: e.target.value as ResearchOptions['recipient'] })
            }
          >
            {Object.entries(recipients).map(([id, name]) => (
              <option value={id} key={id}>
                {name}
                {id === 'fixture' ? '' : ' · 待核'}
              </option>
            ))}
          </select>
        </label>
        <label className="rs-field">
          有效期
          <select
            value={minutes}
            disabled={locked}
            onChange={e => change({ ...options, minutes: Number(e.target.value) })}
          >
            {[1, 5, 30, 60, 1440].map(n => (
              <option key={n} value={n}>
                {n >= 60 ? n / 60 + ' 小时' : n + ' 分钟'}
              </option>
            ))}
          </select>
        </label>
        {grants.pay && (
          <label className="rs-field">
            模拟月上限
            <select
              value={budgetFen}
              disabled={locked}
              onChange={e => change({ ...options, budgetFen: Number(e.target.value) })}
            >
              {[0, 100, 300, 500, 1000, 15000].map(n => (
                <option value={n} key={n}>
                  {yuan(n)}
                </option>
              ))}
            </select>
          </label>
        )}
        {grants.pay && (
          <p className="rs-advice">
            每轮预留 ¥2.00，模拟结算 ¥1.20。
            {balance.frozen ? (
              '已冻结新增模拟付费。'
            ) : (
              <>
                本月现余 {yuan(available)}。
                {available < 320 ? '两轮可能无法完成，额度不足时暂停。' : '到顶暂停，按上海时间归月。'}
              </>
            )}
          </p>
        )}
        <div className="rs-duration">
          <CalendarClock size={15} />
          <span>
            {locked && data.plan.expires
              ? '到期 ' + data.plan.expires.slice(0, 10) + ' ' + clock(data.plan.expires)
              : '现在启动约在 ' + expires + ' 到期'}
            <small>
              {grants.background
                ? local
                  ? '关窗后本机继续。退出程序会中断，重开后按有效授权恢复。'
                  : '关窗或退出桌面后独立服务继续，结束或到期后停止。'
                : '关窗暂停。断线超过 12 秒，后台暂停执行。'}
            </small>
          </span>
        </div>
        {preview && (
          <p className="rs-advice" role="status">
            <Info size={14} />{' '}
            {recipient === 'independent' ? 'C 队须单独授权。' : '本机与服务器须分别授权。'}
            身份、模型版本、运行资格及额度待核，只可保存，不会自动换用其他通道。
          </p>
        )}
        <details className="rs-details" open={grants.send || preview}>
          <summary>字段与接收方预览</summary>
          <p>
            A 队 → {recipients[recipient]} ·{' '}
            {grants.send ? '已选择外发演练，资料许可仍然阻止发送。' : '未选择外发。'}实际发送 0 个字段。
          </p>
          <p>
            本地核对证券代码、报告期、归母净利润、单位、来源、版本和时点。缺少可外发许可，股票代码、行情与成交量、公告原文、研究笔记和回测结果均不发送。
          </p>
          <p>不附带自选排序、持仓、委托、账户、密钥和本机路径。外部服务留存条款待核。</p>
        </details>
      </div>
    </div>
  )
}
