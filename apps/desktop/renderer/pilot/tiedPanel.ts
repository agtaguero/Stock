import { box, button, choice, details, el, paragraph } from './quarterElements'
import { bytesLimit, header, parseTable, seconds } from './tiedInput'
import { at, clock, demo, items, providers, times, trials, TableIssue, type Mark } from './tiedSample'
import { result } from './tiedView'

const copy = (s: string) => paragraph(s, 'tie-copy')
export function mountTied(host: HTMLElement) {
  let epoch = 0
  let stop = 0,
    trial = 0,
    provider = 0
  let personal: Mark[] | undefined
  const controls = box('tie-fields'),
    intro = box('tie-intro'),
    output = box('tie-output')
  const status = el('p', 'tie-status')
  status.setAttribute('role', 'status')
  const root = box('tie-root')
  const source = choice(
    '样本',
    ['demo', 'local'] as const,
    'demo',
    x => (x === 'demo' ? '250 只虚构样本' : '本机分数表'),
    x => {
      clear()
      if (x === 'demo') display()
      else local()
    },
  )
  const when = choice(
    '截止时刻',
    [0, 1, 2],
    0,
    i => clock(times[i]),
    v => {
      stop = v
      display()
    },
  )
  const shuffle = choice(
    '打乱行序与换号',
    trials,
    0,
    v => '第 ' + (v + 1) + ' 批',
    v => {
      trial = v
      display()
    },
  )
  const channel = choice(
    '合成通道',
    [0, 1, 2],
    0,
    i => providers[i],
    v => {
      provider = v
      display()
    },
  )

  function clear() {
    epoch++
    personal = undefined
    output.replaceChildren()
    status.textContent = ''
  }
  function display() {
    if (controls.firstChild !== when) controls.replaceChildren(when, shuffle, channel)
    const d = demo(stop, trial, provider)
    intro.replaceChildren(
      copy(
        '2026-02-26 · B 队先按当时可用的最新版本比分数，同分按固定身份升序，取前 40 名。D 队逐只统计排在前面的样本数，独立核对名次。',
      ),
    )
    status.textContent = ''
    output.replaceChildren(result(d.local, d))
  }
  function local() {
    const input = el('input')
    input.type = 'file'
    input.accept = '.csv'
    input.hidden = true
    input.setAttribute('aria-label', '选择分数表')
    const trigger = button('选择 CSV', () => input.click(), 'tie-primary')
    const discard = button('清除本表', () => {
      clear()
      input.value = ''
      status.textContent = '已清除本页数据。'
    })
    const number = choice(
      '入选上限',
      items,
      40,
      v => v + ' 只',
      () => draw(),
    )
    const time = el('input')
    time.type = 'time'
    time.step = '1'
    time.value = '15:20:00'
    time.setAttribute('aria-label', '本机表截止时刻')
    time.addEventListener('input', draw)
    const label = el('label', 'choice')
    label.append(el('span', 'sub', '本机表截止时刻'), time)
    controls.replaceChildren(label, number, box('tie-actions', trigger, discard, input))
    intro.replaceChildren(
      copy(
        '只选同一天的匿名数字表。入选名额以有效池为限。只在本机核对，个人表不进入通道演练，切回示例或退出即清除。',
      ),
      details(
        '七列表头和填写说明',
        el('code', 'tie-header', header),
        copy(
          '使用 UTF-8 和英文逗号，最多 128 KiB、2048 行。编号为 1 至 250 的稳定代号，版次为 1 至 9999。第三列填 1 代表在池，分数为正负一百万以内的整数。退出填 0，分数留空。',
        ),
        copy(
          '后三列依次为公布、收到和可用时间，同日 HH:MM:SS。截止时刻按可用时间取最高版。同一版要逐列一致。不要填写真实姓名、证券代码或账户。',
        ),
      ),
    )
    function fail(e: unknown) {
      output.replaceChildren()
      status.textContent = e instanceof TableIssue ? e.message : '未能核对本表，请检查后重选。'
    }
    function draw() {
      if (!personal) return
      try {
        const cutoff = seconds(time.value.length === 5 ? time.value + ':00' : time.value)
        const data = at(personal, cutoff, Number(number.querySelector('select')!.value))
        output.replaceChildren(result(data))
        status.textContent =
          '已读 ' +
          personal.length +
          ' 行，' +
          clock(cutoff) +
          ' 有效池 ' +
          data.ranking.length +
          ' 只。仅重放文件记录，未核实历史成分。'
      } catch (e) {
        fail(e)
      }
    }
    input.addEventListener('change', async () => {
      const file = input.files?.[0]
      input.value = ''
      clear()
      if (!file) return
      const mine = epoch
      status.textContent = '正在读取本机数字表…'
      try {
        if (!file.size || file.size > bytesLimit)
          throw new TableIssue('请选择不超过 128 KiB 的非空数字表。')
        const raw = await file.arrayBuffer()
        if (mine !== epoch) return
        personal = parseTable(new Uint8Array(raw))
        draw()
      } catch (e) {
        if (mine === epoch) fail(e)
      }
    })
  }
  root.append(box('tie-form', source, controls), intro, status, output)
  host.replaceChildren(root)
  display()
  return () => {
    clear()
    host.replaceChildren()
  }
}
