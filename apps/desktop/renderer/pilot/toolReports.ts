import exercise from '../../../../docs/evidence/p2/tool-stream.json'
import type { Provider } from './cloudReports'

type Scenario = keyof typeof exercise.openai
type Notes = readonly [string, string, string]
const scenarios = {
  cut: [
    '参数收完后断流',
    '等待首轮回执',
    '已收到完整参数，仍缺少结束标记。保留原申请，不执行工具，也不重新发出。',
  ],
  late: ['中断后补回执', '只补记用量', '完整回执来迟。核对首轮用量后结束，不能恢复这次工具调用。'],
  wrongIndex: ['混入另一个调用', '隔离回执', '一段参数指向另一项工具。无法确定本次完整用量，保留待核。'],
  noUsage: ['缺少用量', '用量待核', '不能把缺失的用量填成零。停止后续步骤，等待对应回执。'],
  revoked: ['复算前撤权', '已收回权限', '已收取首轮用量。执行复算前重新检查权限，操作已经停止。'],
  otherTool: ['请求其他工具', '拒绝调用', '本轮只允许核对成本，清单外的工具不能运行。'],
  otherSample: ['改用其他样例', '拒绝调用', '工具名正确，参数却指向其他版本。不可读取未核准的样本。'],
  quota: ['只够首轮额度', '没有续问', '本机复算已完成。剩余额度不足，保留个人与在途份额，不切换模型。'],
  answerLost: [
    '续问中断',
    '等待续问回执',
    '只确认首轮用量。续问缺少结束标记，已显示的文字不能成为结论。',
  ],
  disagree: [
    '续问与复算不符',
    '拒绝结论',
    '答复称净收益 4.21%，六例独立复算为 4.20%。两轮都记用量，保留分歧。',
  ],
  duplicate: [
    '两次回执都重复',
    '已核对并去重',
    '两轮各有一份相同回执。只执行一次复算，两轮用量各登记一次。',
  ],
  complete: [
    '两轮均完成',
    '两轮核验完成',
    '先核对工具和唯一允许的样本，再按六例复算。续问的净收益与超额均一致。',
  ],
} as const satisfies Record<Scenario, Notes>

export const toolRules = {
  openai: '参数结束、工具项结束、整份答复完成，三处内容必须与逐段收到的参数一致。',
  deepseek: '只接收一个工具编号。结束时核对用量与缓存明细，再等整段结束。',
  qwen: '只接收一个工具编号。工具结束后另收用量，再等整段结束。',
} satisfies Record<Provider, string>

export function toolReports(provider: Provider) {
  return (Object.keys(scenarios) as Scenario[]).map(key => {
    const record = exercise[provider][key]
    const [label, state, detail] = scenarios[key]
    const first = record.usageTokens >= 200
    const final = record.requests === 2 && record.pending === 0
    return {
      key,
      label,
      state,
      detail,
      ...record,
      first: first ? '200 tokens' : '待核',
      answer: record.requests < 2 ? '未发出' : final ? '270 tokens' : '待核',
      total: record.pending
        ? record.usageTokens
          ? record.usageTokens + ' tokens，另有待核'
          : '待核'
        : record.usageTokens + ' tokens',
    }
  })
}
