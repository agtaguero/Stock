import { box, button, choice, details, el, paragraph } from './quarterElements'
import { inspect, limit, providers, type Provider, type Result } from './cloudMeter'
import samples from '../../../../docs/evidence/p2/cloud-meter.json'

const channel = {
  openai: 'OpenAI · Responses',
  deepseek: 'DeepSeek · Chat',
  qwen: '通义千问 · 兼容 Chat',
}
const keys = ['full', 'partial', 'conflict', 'own'] as const
const cases = {
  full: '合成 · 分项核对',
  partial: '合成 · 省略可选字段',
  conflict: '合成 · 缓存冲突',
  own: '本人数字 · 等待选文件',
}
const issues = {
  format: '格式或字段不符。请只保留所选接口的用量对象，检查重复字段、整数范围和文件大小。',
  total: '总数与输入加输出不符。',
  cache: '缓存分项不符。请检查命中、写入、时长拆分或两处命中数。',
  output: '输出明细超过总输出。',
}
const n = (v: number | null) => (v === null ? '待核' : v.toLocaleString('zh-CN'))
const cell = (title: string, count: number | null, why: string) =>
  box(
    'tr-cell',
    el('span', '', title),
    el('strong', count === null ? 'tr-warn' : '', n(count)),
    paragraph(why),
  )

function rows(provider: Provider, r: Result) {
  if (typeof r === 'string') return paragraph(issues[r] + ' 未采用这份记录。', 'tr-warn')
  const summary = box(
    'tr-status',
    box(
      'tr-top',
      el('strong', '', '共 ' + n(r.total) + ' 个 Token'),
      el('span', '', n(r.incoming) + ' 输入 ＋ ' + n(r.outgoing) + ' 输出'),
    ),
    paragraph('缓存已经包含在输入中。输出的细项也不重复加总。'),
  )
  const type = provider === 'deepseek'
  const missing = r.read === null || (!type && r.write === null)
  const missingText = type
    ? '只按命中、未命中分，不能从未命中数推断写入。'
    : missing
      ? '读取和写入没有同时给出，普通输入仍待核。'
      : '输入核对　' +
        n(r.incoming) +
        ' − ' +
        n(r.read) +
        ' 读取 − ' +
        n(r.write) +
        ' 写入 ＝ ' +
        n(r.ordinary) +
        ' 普通输入'
  const grid = box(
    'tr-grid',
    cell('缓存命中', r.read, type ? '两处都给出时只计一次' : '属于输入的一部分'),
    ...(type
      ? [cell('未命中', r.missed, '与命中相加应等于输入')]
      : [
          cell('缓存写入', r.write, provider === 'openai' ? '不同存续时间合计' : '与命中分开'),
          cell('普通输入', r.ordinary, '从输入扣除读与写'),
        ]),
    cell('其中推理', r.reasoning, '包含在输出中'),
    ...(type ? [cell('其中安全复核', r.safety, '包含在输出中')] : []),
  )
  const body = box('meter-result', summary, grid, paragraph(missingText, missing ? 'tr-warn' : ''))
  if (provider === 'openai')
    body.append(
      paragraph(
        r.short === null
          ? '未给写入时长明细，不能分配到两个时段。'
          : '写入核对　' +
              n(r.short) +
              '（30 分钟）＋ ' +
              n(r.long) +
              '（12 小时）＝ ' +
              n(r.write) +
              '。合计只记一次。',
      ),
    )
  return body
}

function guide() {
  return details(
    '怎样准备自己的用量文件',
    paragraph(
      '选对接口。只取本人有权核对的一次回复中的 usage 对象，例如 {"prompt_tokens":7,"completion_tokens":2,"total_tokens":9} 可用千问兼容 Chat 核对。文件用 UTF-8 JSON，可带 BOM，最大 4 KiB。不要放 usage 外层、提示词、正文、账号或密钥。',
    ),
    paragraph(
      '只接受样例所示的字段及十进制非负整数，上限 10 亿。拒绝字符串、小数、指数、转义字段名、重复项与额外字段。千问兼容 Chat 可另有 completion_tokens_details.reasoning_tokens。详情可省略，未给出的数不填零。',
    ),
    paragraph(
      'DeepSeek 需要顶层命中数和未命中数。OpenAI 如给出写入时长，必须同时给出写入总数、30 分钟与 12 小时明细。样例没有账号和真实费率。其他接口或额外计费项请先分开核实。',
    ),
  )
}

export function mountMeter(host: HTMLElement) {
  let provider: Provider = 'openai'
  let generation = 0
  const shell = box('tr-root')
  shell.classList.add('qr-meter')
  const results = box('meter-view')
  const message = paragraph('', 'tr-message')
  message.setAttribute('role', 'status')
  const file = el('input')
  file.type = 'file'
  file.hidden = true
  file.accept = '.json'
  file.setAttribute('aria-label', '选择单次用量 JSON')
  const selectProvider = choice(
    '核对接口',
    providers,
    provider,
    v => channel[v],
    p => {
      const wasFile = sample.value === 'own'
      provider = p
      if (wasFile) clear()
      else show(sample.value)
    },
  )
  const scenario = choice('数字来源', keys, 'full', v => cases[v], show)
  const sample = scenario.querySelector('select')!
  function clear() {
    generation++
    file.value = ''
    results.replaceChildren()
    sample.value = 'own'
    message.textContent = '请选择本机的数字文件。切换接口后需重新选择。'
  }
  function finish(data: Uint8Array, own: boolean) {
    const r = inspect(provider, data)
    message.textContent =
      (own ? '本人文件 · ' : '合成数字 · ') +
      channel[provider] +
      (typeof r === 'string' ? ' · 待更正' : ' · 已核对总数')
    results.replaceChildren(rows(provider, r))
  }
  function show(key: string) {
    clear()
    const index = keys.findIndex(k => k === key)
    if (index < 0 || key === 'own') return
    sample.value = key
    const s = JSON.stringify(samples[provider][index], null, 2)
    finish(new TextEncoder().encode(s), false)
    results.append(details('查看合成字段', el('pre', 'meter-sample', s)))
  }
  file.addEventListener('change', async () => {
    const entry = file.files?.[0]
    clear()
    if (!entry) return
    const ticket = generation,
      original = provider
    message.textContent = '正在本机核对数字…'
    try {
      if (!entry.size || entry.size > limit) throw Error()
      const array = await entry.arrayBuffer()
      if (generation !== ticket || provider !== original) return
      finish(new Uint8Array(array), true)
    } catch {
      if (ticket === generation)
        message.textContent = '没有读取用量。请选择非空且不超过 4 KiB 的 JSON 文件。'
    }
  })
  shell.append(
    el('h4', 'tr-title', '单次用量 · 缓存算了几次？'),
    paragraph('只对照数字，不连接供应商。未提供的明细保留待核，不能推断套餐余额或实际账单。'),
    box('tr-fields', selectProvider, scenario),
    box(
      'tr-actions',
      button('选择用量文件', () => {
        clear()
        file.click()
      }),
      button('清除数字', clear),
    ),
    file,
    message,
    results,
    guide(),
    paragraph('本人文件只在本页读取，不显示文件名与原文，不保存、不外发。清除、切换或退出后需重选。'),
  )
  host.replaceChildren(shell)
  show('full')
  return () => {
    clear()
    shell.remove()
  }
}
