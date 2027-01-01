import { box, button, choice, details, el, paragraph } from './quarterElements'
import { names, options, pairs, reconstruct, stops, type Stop, type Scenario } from './benchmark'
import { TableIssue, header, readNumeric, sizeLimit } from './benchmarkInput'
import { show } from './benchmarkView'

const modes = { baseline: '原始交卷', exposed: '追加干预', second: '同版加审', disjoint: '零共同题' }
const notes = {
  baseline: '每题独立交卷，D 队只用收入减支出核对净额。三种协议使用合成回执，不做真实模型排名。',
  exposed: '甲提前看到第 2 题摘要。乙在第 7 题多获预算，第 14 题多获资料。保留原始错答和费用。',
  second: '甲的同一版本另答第 2 题。加审计入用量，不能替换原答。只有含甲的组合能看到这笔记录。',
  disjoint: '只保留甲的前十题与乙的后十题。没有双方按时交卷的共同题。',
}
const allPairs = [0, 1, 2] as const
const copy = (text: string) => paragraph(text, 'bm-copy')

export function mountBenchmark(host: HTMLElement) {
  let epoch = 0
  let pair = 0,
    mode: Scenario = 'baseline',
    stop: Stop = 20
  const form = box('bm-fields'),
    intro = box('bm-intro'),
    output = box('bm-output')
  const message = el('p', 'bm-status')
  message.setAttribute('role', 'status')
  const root = box('bm-root')
  const pairChoice = choice(
    '配对通道',
    allPairs,
    0,
    v => pairs[v].map(p => names[p]).join(' / '),
    v => {
      pair = v
      display()
    },
  )
  const scenarioChoice = choice(
    '复核条件',
    options,
    'baseline',
    v => modes[v],
    v => {
      mode = v
      if (v === 'disjoint') {
        pair = 0
        pairSelect.value = '0'
      }
      pairSelect.disabled = v === 'disjoint'
      display()
    },
  )
  const observation = choice(
    '观察时点',
    stops,
    20,
    v => v + ' 分钟',
    v => {
      stop = v
      display()
    },
  )
  const pairSelect = pairChoice.querySelector('select')!
  const source = choice(
    '数据',
    ['demo', 'personal'] as const,
    'demo',
    x => (x === 'demo' ? '合成回放' : '本人数字表'),
    v => {
      reset()
      if (v === 'demo') display()
      else personal()
    },
  )

  function reset() {
    epoch++
    output.replaceChildren()
    form.replaceChildren()
    intro.replaceChildren()
    message.textContent = ''
  }

  function display() {
    epoch++
    if (form.firstChild !== pairChoice) form.replaceChildren(pairChoice, scenarioChoice, observation)
    const primary = pairs[pair]
    const initial = mode === 'second' || mode === 'exposed' ? 2 : pair === 0 ? 2 : 10
    intro.replaceChildren(copy(notes[mode]))
    message.textContent = ''
    output.replaceChildren(
      show(
        reconstruct(pair, mode, stop),
        primary.map(p => names[p]),
        initial,
        false,
      ),
    )
  }

  function personal() {
    const input = el('input')
    input.type = 'file'
    input.accept = '.csv'
    input.setAttribute('aria-label', '选择本人同题表')
    const trigger = button('选择 CSV', () => input.click(), 'bm-open')
    const clear = button(
      '清除本表',
      () => {
        epoch++
        input.value = ''
        output.replaceChildren()
        message.textContent = '已清除本页数据。'
      },
      'bm-clear',
    )
    input.hidden = true
    form.replaceChildren(trigger, clear, input)
    intro.replaceChildren(
      copy(
        '只读一份 20 题的自报数字表。用时按秒，费用按分。请勿加入姓名、代码、题目、密钥或原始报文。切换数据或退出即清除。',
      ),
      details(
        '表头和填写说明',
        el('code', 'bm-header', header),
        copy(
          'UTF-8，英文逗号，最多 8192 字节。先写 1 到 20 的连续题号和标准答案。接着分别写甲、乙的用时、答案、干预码、用量、费用。数字均为整数。',
        ),
        copy(
          '用时 0 至 3600 秒。用时与答案同时留空表示未见答卷。干预码 0 为无，1 为见摘要，2 为加预算，3 为加资料。用量和费用可分别留空待核。',
        ),
        copy('示例首行数字如下。'),
        el('code', 'bm-header', '1,100,20,100,0,270,2,35,100,0,270,3'),
      ),
    )
    input.addEventListener('change', async () => {
      const mark = ++epoch
      const file = input.files?.[0]
      input.value = ''
      output.replaceChildren()
      message.textContent = ''
      if (!file) return
      try {
        if (!file.size || file.size > sizeLimit) throw new TableIssue('请选择 1 至 8192 字节的 CSV。')
        message.textContent = '正在核对本人表…'
        const data = new Uint8Array(await file.arrayBuffer())
        if (mark !== epoch) return
        const rows = readNumeric(data)
        output.replaceChildren(show(rows, ['甲方', '乙方'], 1, true))
        message.textContent = '已读入 20 题 · 仅自报数字，未核实回执或费用。'
      } catch (e) {
        if (mark !== epoch) return
        output.replaceChildren()
        message.textContent = e instanceof TableIssue ? e.message : '文件未能读取，请重新选择。'
      }
    })
  }
  root.append(box('bm-controls', source, form), intro, message, output)
  host.replaceChildren(root)
  display()
  return () => {
    reset()
    host.replaceChildren()
  }
}
