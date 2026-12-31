import { useState } from 'react'
import { Row, Segmented } from '@stock/ui'
import data from '../../../../docs/evidence/p2/rights.json'
import type { Provider } from './cloudReports'
import { providers } from './formatting'

type Item = keyof typeof data.cases
type Phase = keyof typeof data.lifecycle
const paths = {
  text: ['公告原文', '原文限本机阅读。公告里要求扩大工具权限的文字不会改变许可。'],
  daily: ['手查行情', '只准个人查看。查询成功也没有取得云端处理、导出或保存的许可。'],
  'tool-text': [
    '工具返回的公告片段',
    '工具结果包含只准本机阅读的原文。即使复算样例可以外发，混入原文后仍会被拦截。',
  ],
  'mixed-summary': [
    '含原文信息的摘要',
    '摘要依赖公告、研究样本和成本。改写或缩短文字不会解除原文限制。',
  ],
  'quote-factor': ['含手查行情的指标', '受限的行情与合成研究样本合用时，继续遵守行情的本机阅读范围。'],
  'synthetic-recheck': [
    '虚构样本与成本',
    '两项合成资料在本例中都允许复核。任意一项到期，依赖它的工作就停止。',
  ],
  'synthetic-metrics': ['虚构样本', '单独使用合成样本，不依赖成本资料。成本许可到期时仍能继续。'],
} as const satisfies Record<Item, readonly [string, string]>
const phases = {
  before: [
    '原队列',
    '尚在有效期内',
    '三路续问都依赖研究样本和成本，另有一项只依赖样本的导出测试。两份缓存都只有测试引用。',
  ],
  expired: [
    '成本到期',
    '三路续问已取消',
    '第 10 秒成本资料到期。只依赖样本的一项导出测试仍可继续，保留一份样本引用。',
  ],
  revoked: [
    '撤回样本',
    '不再保留引用',
    '剩余一项通过用途检查后，第 11 秒撤回研究样本。剩下的公告和行情只允许查看。',
  ],
  restored: [
    '恢复副本',
    '全部停用',
    '从第 1 秒的原队列另行恢复，各项许可全部关闭。原来的四个测试任务均不能继续。',
  ],
} as const satisfies Record<Phase, readonly [label: string, status: string, detail: string]>
const localNames = {
  display: '查看',
  calculate: '复算',
  cache: '缓存',
  save: '保存',
  export: '导出',
  adopt: '采纳',
}
const items = Object.keys(paths) as Item[]
const actions = Object.keys(localNames) as (keyof typeof localNames)[]
const points = (Object.keys(phases) as Phase[]).map(p => [p, phases[p][0]] as const)
const channels = (Object.keys(providers) as Provider[]).map(k => [k, providers[k]] as const)

function Scope() {
  const [item, setItem] = useState<Item>('tool-text')
  const [provider, choose] = useState<Provider>('openai')
  const row = data.cases[item]
  const c = row[provider]
  const local = (ok: boolean) =>
    actions
      .filter(k => row.local[k] === ok)
      .map(k => localNames[k])
      .join('、') || '无'
  return (
    <section className="cloud-study" aria-label="逐项核对资料用途">
      <div>
        <h4>工具返回的资料能发给模型吗？</h4>
        <Segmented value={provider} options={channels} label="核对通道" onChange={choose} />
        <label className="cloud-field">
          <span>选择一份合成资料</span>
          <select value={item} onChange={e => setItem(e.target.value as Item)}>
            {items.map(k => (
              <option key={k} value={k}>
                {paths[k][0]}
              </option>
            ))}
          </select>
        </label>
        <p>{paths[item][1]}</p>
        <p>本例只检查资料许可。模型资格、额度与实际发送仍须单独批准。</p>
      </div>
      <div className="cloud-recap" aria-live="polite" aria-atomic>
        <span>
          {providers[provider]} · {paths[item][0]}
        </span>
        <strong>{c.send ? '符合测试许可' : '仅限本机阅读'}</strong>
        <Row name="首次请求">{c.send ? '允许测试' : '拦截'}</Row>
        <Row name="工具续问">{c.followup ? '允许测试' : '拦截'}</Row>
        <Row name="云端摘要">{c.summary ? '允许测试' : '拦截'}</Row>
        <p>本机允许 · {local(true)}</p>
        <p>本机拦截 · {local(false)}</p>
      </div>
    </section>
  )
}

function Timeline() {
  const [point, select] = useState<Phase>('expired')
  const counts = data.lifecycle[point]
  return (
    <section className="cloud-study" aria-label="许可变化与任务清理">
      <div>
        <h4>一项许可到期，哪些工作还能继续？</h4>
        <Segmented value={point} onChange={select} options={points} label="许可变化" />
        <p>{phases[point][2]}</p>
        <p>用同一组虚构样例复核。只登记结果，没有生成文件、发起请求或保存原文。</p>
      </div>
      <div className="cloud-recap" aria-live="polite" aria-atomic>
        <span>四项资料许可 · 独立临时库</span>
        <strong>{phases[point][1]}</strong>
        <Row name="仍有效的资料许可">{counts.grants} 项</Row>
        <Row name="仍在排队">{counts.queued} 项</Row>
        <Row name="累计取消">{counts.cancelled} 项</Row>
        <Row name="保留的引用">{counts.held} 份</Row>
        <Row name="累计清理的引用">{counts.purged} 份</Row>
      </div>
    </section>
  )
}

export function ScopeReview() {
  const [view, set] = useState<'scope' | 'time'>('scope')
  return (
    <>
      <Segmented
        value={view}
        onChange={set}
        label="资料许可试验"
        options={[
          ['scope', '按资料核对'],
          ['time', '到期与撤权'],
        ]}
      />
      {view === 'scope' ? <Scope /> : <Timeline />}
    </>
  )
}
