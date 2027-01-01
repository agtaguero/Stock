import { lazy, Suspense, useId, useRef, useState } from 'react'
import { Check, Play } from 'lucide-react'
import type { PilotResearch } from '@stock/contracts'
import { Row, Segmented } from '@stock/ui'
import type { Dispatch } from './usePilot'
import { count, price, providers, scenarios, stamp } from './formatting'
import { Resources } from './Resources'
import type { View } from './cloudReports'
import './research.css'

const seal = { sealed: '已封存', reproduced: '已复现', absent: '缺席' }
const PrivateReview = lazy(() => import('./PrivateReview'))
const DayLimitsReview = lazy(() => import('./DayLimitsReview'))
const EarningsReview = lazy(() => import('./EarningsReview'))
const CChallengeReview = lazy(() => import('./CChallengeReview'))
const teamModes = [
  ['archive', '独立归档'],
  ['access', '换队与转述'],
  ['earnings', 'A 队更正'],
  ['challenge', 'C 队反证'],
  ['limits', '机动额度'],
] as const

type TeamProps = { research: PilotResearch; readOnly: boolean }
export function Teams(props: TeamProps) {
  const [mode, choose] = useState<(typeof teamModes)[number][0]>('archive')
  if (props.readOnly) return <TeamArchive {...props} />
  return (
    <>
      <div className="pilot-intro">
        <Segmented
          className="team-sections"
          label="查看团队隔离"
          value={mode}
          options={teamModes}
          onChange={choose}
        />
      </div>
      {mode === 'archive' ? (
        <TeamArchive {...props} />
      ) : (
        <Suspense fallback={<p role="status">正在读取隔离演练…</p>}>
          {mode === 'limits' ? (
            <DayLimitsReview />
          ) : mode === 'earnings' ? (
            <EarningsReview />
          ) : mode === 'challenge' ? (
            <CChallengeReview />
          ) : (
            <PrivateReview />
          )}
        </Suspense>
      )}
    </>
  )
}

function TeamArchive({ research: { teams, isolation }, readOnly }: TeamProps) {
  return (
    <>
      <div className="pilot-intro">
        <h3>四队独立归档</h3>
        <span>公共披露 {stamp(isolation.disclosureAt)} · 上海时间</span>
      </div>
      <p className="pilot-hint">
        这里核对封存时的记录。在云端通道中切换服务或测试故障，不会改写这份归档。
      </p>
      <div className="pilot-split pilot-independence">
        <ul aria-label="团队独立记录" className="pilot-teams">
          {teams.map(team => (
            <li key={team.team}>
              <span className="pilot-letter" aria-hidden>
                {team.team}
              </span>
              <div>
                <div className="pilot-team-title">
                  <h4>
                    <span className="sr-only">{team.team} 队 · </span>
                    {team.role}
                  </h4>
                  <span>{providers[team.provider]}</span>
                  <b>{seal[team.status]}</b>
                </div>
                <p>{team.decision}</p>
                <small>{team.sealedAt ? '封存于 ' + stamp(team.sealedAt) : '无封存记录'}</small>
              </div>
            </li>
          ))}
        </ul>
        <section className="pilot-checks">
          <h4>隔离检查</h4>
          <Row name="C 队独立判断">{isolation.cIndependent ? '已核对' : '待核对'}</Row>
          <Row name="D 队复现">{isolation.dReproduced ? '已复现' : '未复现'}</Row>
          <Row name="读取其他队私有资料">{isolation.privateReadBlocked ? '已拦截' : '未拦截'}</Row>
          <Row name="最终留出样本读取">{count(isolation.holdoutReads)} 次</Row>
          <Row name="重复使用留出样本">{isolation.reuseBlocked ? '已拦截' : '未拦截'}</Row>
          <p className="pilot-hint">
            留出样本用于最后一次检验。已披露的数据不能再当作未看过的独立样本。
          </p>
          {!readOnly && <Resources />}
        </section>
      </div>
    </>
  )
}

type Cloud = PilotResearch['cloud']
const CloudReview = lazy(() => import('./CloudReview'))
const modes = [
  ['test', '通道测试'],
  ['stream', '流式回执'],
  ['recovery', '跨月恢复'],
  ['usage', '用量月报'],
  ['cost', '费用试算'],
  ['benchmark', '同题复核'],
  ['holds', '额度预留'],
  ['routing', '岗位预检'],
  ['scope', '资料权限'],
] as const
const providerOptions = (Object.keys(providers) as Cloud['provider'][]).map(
  key => [key, providers[key]] as const,
)
const states = {
  completed: '核验完成',
  paused: '已暂停',
  stopped: '已停止',
  revoked: '权限已撤回',
  pending: '结果待核',
}

export function CloudTest({ cloud, dispatch }: { cloud: Cloud; dispatch: Dispatch }) {
  const [mode, switchMode] = useState<View>('test')
  const view = dispatch.readOnly ? 'test' : mode
  const [provider, choose] = useState(cloud.provider)
  const [scenario, select] = useState(cloud.scenario)
  const dirty = cloud.provider !== provider || cloud.scenario !== scenario
  const group = useId()
  const receipt = useRef<HTMLElement>(null)
  const run = (trigger: HTMLButtonElement) => {
    dispatch.send({ action: 'run', provider, scenario }, () => {
      const result = receipt.current
      if (
        result &&
        document.activeElement === trigger &&
        result.getBoundingClientRect().top > trigger.getBoundingClientRect().bottom
      ) {
        result.focus({ preventScroll: true })
        result.scrollIntoView({ block: 'start' })
      }
    })
  }
  return (
    <>
      <div className="pilot-intro">
        <h3>{view === 'test' ? '云端通道测试' : '云端通道核对'}</h3>
        {!dispatch.readOnly && (
          <Segmented
            className="cloud-sections"
            label="云端通道内容"
            options={modes}
            value={view}
            onChange={switchMode}
          />
        )}
      </div>
      {view !== 'test' ? (
        <Suspense fallback={<p role="status">读取固定回执…</p>}>
          <CloudReview view={view} />
        </Suspense>
      ) : (
        <div className={dispatch.readOnly ? 'pilot-cloud-history' : 'pilot-split pilot-cloud'}>
          {!dispatch.readOnly && (
            <section className="pilot-request">
              <h4>选择服务</h4>
              <Segmented
                label="模拟云端服务"
                value={provider}
                onChange={choose}
                options={providerOptions}
              />
              <fieldset>
                <legend>测试场景</legend>
                <div>
                  {(Object.keys(scenarios) as Cloud['scenario'][]).map(key => (
                    <label key={key}>
                      <input
                        type="radio"
                        name={group}
                        checked={scenario === key}
                        onChange={() => select(key)}
                      />
                      {scenarios[key]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <button
                className="button primary"
                type="button"
                aria-disabled={dispatch.disabled}
                onClick={e => run(e.currentTarget)}
              >
                <Play size={14} aria-hidden />{' '}
                {cloud.status === 'pending' ? '新建独立测试' : '运行通道测试'}
              </button>
              {cloud.status === 'pending' && (
                <p className="pilot-note">原请求待核，不会重发。新测试使用独立的模拟额度。</p>
              )}
              <p className="pilot-hint">
                按所选场景核对固定回执和 B 队冻结样本。不读取密钥，不调用真实模型。额度与用量均为演练值。
              </p>
            </section>
          )}
          <section ref={receipt} tabIndex={-1} className="pilot-receipt" aria-label="已确认的通道回执">
            <div className="pilot-receipt-title">
              <h4>已确认回执</h4>
              {!dispatch.readOnly && (
                <span className={dirty ? 'pilot-note' : 'muted'}>
                  {dirty ? '选项已改，尚未运行' : '与当前选项一致'}
                </span>
              )}
            </div>
            <div className="pilot-receipt-head">
              <span>
                {providers[cloud.provider]} · {scenarios[cloud.scenario]}
              </span>
              <strong data-complete={cloud.status === 'completed'}>
                {cloud.status === 'completed' && <Check size={17} aria-hidden />}
                {states[cloud.status]}
              </strong>
            </div>
            <p>{cloud.reason}</p>
            <div className="pilot-cloud-data">
              <Row name="模拟请求">{count(cloud.requests)} 次</Row>
              <Row name="工具调用">{count(cloud.toolCalls)} 次</Row>
              <Row name="额度剩余">
                {count(cloud.remaining)} / {count(cloud.allowance)} 次
              </Row>
              <Row name="待核请求">{count(cloud.pending)} 次</Row>
              <Row name="模拟用量">{count(cloud.usageTokens)} tokens</Row>
              <Row name="重复回执">{count(cloud.duplicateReceipts)} 次</Row>
            </div>
            <div className="pilot-footprint">
              <span>实际外发 {cloud.externalRequests} 次</span>
              <span>实际扣费 {price(cloud.spentFen)} 元</span>
              <span>{cloud.localFallback ? '已转本机模型' : '未转本机模型'}</span>
            </div>
            <h4>
              核验过程 <small>{cloud.model}</small>
            </h4>
            <ol className="pilot-timeline">
              {cloud.steps.map((step, index) => (
                <li key={index}>
                  <b>{step.phase}</b>
                  <p>{step.message}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
    </>
  )
}
