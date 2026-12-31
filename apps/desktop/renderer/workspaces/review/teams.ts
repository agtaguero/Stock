import type { Detail, MarketEvent } from '@stock/contracts'

export interface ResearchLane {
  letter: string
  label: string
  task: string
  state: '未参与' | '待开始' | '尚未提交' | '验证未过线' | '明确反对' | '继续观察' | '缺报' | '等待公开'
  started?: MarketEvent
  record?: MarketEvent
  outcome?: MarketEvent
}

export function teamLanes(item: Detail): ResearchLane[] {
  const find = (title: string) => item.events.find(e => e.title === title)
  const assigned = find('派给 A、B')
  const shared = find('A、B 开始研究')
  const topic = find('A 队立题：提价传得下去吗')
  const c = find('C 开始研究')
  const result = find('B 队策略未过线')
  const revealed = find('总监决定暂不买入')
  const idle = '未参与'
  const pending = '尚未提交'
  const ready = shared ? pending : assigned ? '待开始' : idle
  return [
    {
      letter: 'A',
      label: '基本面',
      task: topic ? '提价能否传导到新订单' : assigned ? '核对订单何时转化为收入' : '',
      state: topic ? pending : revealed ? '继续观察' : result ? '等待公开' : ready,
      started: topic ?? shared,
      record: topic ?? shared ?? assigned,
    },
    {
      letter: 'B',
      label: '量化交易',
      task: assigned ? '相似放量之后，扣费还能否跑赢基准' : '',
      state: result ? '验证未过线' : ready,
      started: shared,
      record: result ?? shared ?? assigned,
      outcome: result,
    },
    {
      letter: 'C',
      label: '自主综合',
      task: c ? '核实价格变化与订单的关系' : '',
      state: !c ? idle : revealed ? '缺报' : result ? '等待公开' : pending,
      started: c,
      record: c,
    },
    { letter: 'D', label: '创新实验室', task: '仅使用实验账户', state: idle },
  ]
}
