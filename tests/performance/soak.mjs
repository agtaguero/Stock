// Node 24 + Linux. Output is JSON Lines with counters only. Real time, no fake clock.
import { expect } from '@playwright/test'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { launch, at, demo, moment } from '../e2e/fixture.ts'
import { resources, restartChild } from './linux.mjs'

const duration = Number(process.argv[2] || 28800)
const cadence = Number(process.argv[3] || 60)
assert.ok(Number.isInteger(duration) && duration >= 10 && duration <= 86400)
assert.ok(Number.isInteger(cadence) && cadence >= 5 && cadence <= 300)
const references = process.argv[4] === '--review-references'
const disclosures = references || process.argv[4] === '--review-disclosures'
const reviewFiles = disclosures || process.argv[4] === '--review-files'
const picker = process.argv[5]
const inputs =
  references &&
  ['native', 'inline'].includes(picker) &&
  ['--measure-inputs', '--measure-roles'].includes(process.argv[6]) &&
  process.argv.length === 7
const reviewEvery = inputs ? 4 : 5
const observe =
  inputs || (references && ['buffer', 'inline'].includes(picker) && process.argv.length === 6)
assert.ok(process.argv.length <= 4 || (reviewFiles && process.argv.length === 5) || observe)
if (observe) {
  assert.equal(process.env.GUANCHAO_TEST_CONTAINER, '1')
  assert.ok(process.env.GUANCHAO_APP && process.platform === 'linux')
}
const temp = resolve('tmp')
await mkdir(temp, { recursive: true })
const root = await mkdtemp(join(temp, 'soak-'))
const session = await launch(root)
const { app, page, close } = session
const start = performance.now()
const elapsed = () => Math.round(performance.now() - start)
const status = () => page.evaluate(() => window.guanchao.status())
const first = await status()
let probe, afterEnd, study, queries, updates, switches, began, roles
let cycle = 0,
  restarts = 0,
  secondary = 0,
  ticks = 0
const stamp = () => page.locator('.desktop').getAttribute('data-at')
const advance = async from =>
  page.waitForFunction(
    value =>
      document.querySelector('.desktop')?.dataset.at > value && !document.querySelector('.status-strip'),
    from,
    { timeout: 18000 },
  )

// Synthetic fixtures only. Context switches and file-picker IPC are part of
// the sample. Only explicit native mode opens the OS chooser. No external data or inference.
async function reviewLocal() {
  const header =
    'exchange,code,trade_date,open,high,low,close,pre_close,volume_shares,amount_yuan,adjustment'
  const rows = [header]
  for (let i = 0; i < 5000; i++)
    for (const date of ['20251225', '20251226', '20251229', '20251230']) {
      rows.push(['SZ', 300000 + i, date, 11, 13, 10, 12, 11, 360, 4200, 'raw'].join(','))
    }
  const first = rows.join('\n') + '\n'
  const input = async (label, content) => {
    const element = page.getByLabel(label, { exact: true })
    if (probe) {
      await expect(element).toBeEnabled()
      if (label === '选择日线文件 A') await probe.mark()
      if (picker === 'native') return study.select(element, content)
      if (picker === 'inline') return probe.attach(element, content)
    }
    return element.setInputFiles({
      name: 'fixture.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(content),
    })
  }
  await page.locator('#settings-data').click()
  await page.getByRole('radio', { name: '本机接入' }).click()
  await page.getByRole('radio', { name: '整表核对' }).click()
  await input('选择日线文件 A', first)
  await input('选择日线文件 B', first.replaceAll(',10,12,11,360,', ',10,12.01,11,360,'))
  const compare = page.getByRole('button', { name: '核对两份文件' })
  if (study) queries = [await study.timed(compare, '20,000 条待核')]
  else await compare.click()
  const result = page.getByRole('region', { name: '整表核对结果' })
  await expect(result).toContainText('20,000 条待核')
  const last = result.getByRole('button', { name: '末页' })
  if (study) queries.push(await study.timed(last, '304999.SZ'))
  else await last.click()
  await expect(result).toContainText('304999.SZ')
  await expect(result).toContainText('12.01 元')
  await page.getByRole('radio', { name: '利润表' }).click()
  await input(
    '选择利润表文件',
    'ts_code,ann_date,f_ann_date,end_date,report_type,n_income,n_income_attr_p,minority_gain\n' +
      '300001.SZ,20250428,20250429,20241231,1,1322000.01,1056000,266000\n',
  )
  await expect(page.getByRole('region', { name: '利润表核对结果' })).toContainText('待核差额 0.01')
  if (disclosures) {
    const names =
      '证券代码,报告期,实际公告日,报表口径,利润单位,净利润,归属于母公司股东的净利润,少数股东损益,每股收益单位,基本每股收益,稀释每股收益'
    const rows = (line, headings = names) =>
      [
        headings,
        ...Array.from({ length: 2000 }, (_, k) => String(300000 + k) + '.SZ,20241231,' + line),
      ].join('\n') + '\n'
    await input('选择利润表文件', rows('20250426,合并累计,元,1500000,1234000,266000,元/股,0.91,0.90'))
    const list = page.getByRole('region', { name: '利润表核对结果' })
    await expect(list).toContainText('有效记录 2,000 条')
    await list.getByLabel('证券代码').fill('301999')
    const record = list.getByRole('listitem')
    await expect(record).toHaveCount(1)
    await expect(record).toContainText('CSV 第 2001 行')
    await record.getByRole('button', { name: '逐项对照' }).click()
    await input(
      '选择 B 利润表文件',
      rows(
        '20250429,合并累计,万元,132.200001,105.6,26.6,元/股,0.81,0.80',
        references ? names.replace('母公司股东', '母公司所有者') : names,
      ),
    )
    const pair = page.getByRole('region', { name: '对照另一条利润表记录' })
    await expect(pair).toContainText('另一文件 · 符合条件 1 条')
    await pair.getByLabel('选择 B 记录').selectOption('2001')
    await expect(pair).toContainText('可比 5 项　不同 4 项　未算 0 项')
    await expect(pair.getByRole('table')).toContainText('-177,999.99')
    await expect(pair.getByRole('table')).toContainText('-0.1')
    await pair.getByRole('button', { name: '改看 A − B' }).click()
    await expect(pair.getByRole('table')).toContainText('+178,000')
    await list.getByLabel('实际公告日早于').fill('2025-04-29')
    await expect(pair).toHaveCount(0)
    await expect(list).not.toContainText('105.6')
    await page.getByRole('button', { name: '清空结果' }).click()
    await expect(list).toHaveCount(0)
  }
  if (references) {
    await page.getByRole('radio', { name: '日线文件' }).click()
    const source = ['ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol']
    for (let i = 0; i < 5000; i++) {
      const symbol = String(300000 + i) + '.SZ,'
      source.push(
        symbol + '20251225,12,12,12,12,12,0,0,1',
        symbol + '20251226,12,12.20,12,12.10,11.90,0.10,0.83,1',
        symbol + '20251229,12,12.10,11.90,12,12.10,-0.1,-0.8264,1',
        symbol + '20251230,12,12.2,12,12.2,,0.20,1.67,1',
      )
    }
    await input('选择历史日线文件', source.join('\n') + '\n')
    const preview = page.getByRole('region', { name: '日线预览' })
    await expect(preview).toContainText('20,000 条')
    await expect(preview).toContainText('5000 条有涨跌数据但缺文件前收')
    await expect(preview).toContainText('5000 条涨跌额与本行收盘、前收不符')
    await expect(preview).toContainText('5000 条涨跌幅与重算结果不符')
    const detail = preview.locator('.change-review')
    await expect(detail.locator('summary')).toContainText('5,000 条（显示前 6 条）')
    await detail.locator('summary').click()
    const tables = detail.getByRole('table')
    await expect(tables).toHaveCount(6)
    await expect(tables.last()).toHaveAccessibleName(/第 22 条.*300005.SZ.*2025-12-26/)
    await expect(tables.last().getByRole('cell')).toHaveText(['0.10 元', '+0.20 元', '0.83%', '+1.68%'])
    await preview.getByRole('button', { name: '关闭预览' }).click()
    await expect(preview).toHaveCount(0)
  }
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  assert.deepEqual(await page.evaluate(() => window.guanchao.dailyEditions()), [])
}

async function sample(phase) {
  const state = await status()
  const windows = app.windows().length
  assert.equal(state.database, first.database)
  assert.ok(!state.ai && !state.trading && !state.busy)
  assert.equal(state.subscriptions, phase === 'playing' ? 1 : 0)
  assert.equal(windows, phase === 'multiple' ? 2 : 1)
  const record = {
    phase,
    ...(phase === 'start' && reviewFiles ? { reviewFiles: true } : {}),
    ...(phase === 'start' && disclosures ? { disclosures: true } : {}),
    ...(phase === 'start' && references ? { references: true } : {}),
    ...(phase === 'start' && probe ? { picker } : {}),
    ...(phase === 'start' && study ? { version: study.version, reviewEvery, duration, cadence } : {}),
    ...(phase === 'playing' && study ? { switches, began } : {}),
    ...(phase === 'review' && study ? { queries } : {}),
    ...(phase === 'review' && study && picker === 'native'
      ? { confirmations: study.confirmations }
      : {}),
    ...(phase === 'idle' && study ? { updates } : {}),
    ...(phase === 'review' && references
      ? { referenceRows: 20000, discrepancies: 5000, missingReferences: 5000, differenceExamples: 6 }
      : {}),
    ...(phase === 'review' && disclosures ? { statementRows: 4000, comparedFields: 5 } : {}),
    ms: elapsed(),
    cycle,
    restarts,
    secondary,
    ticks,
    windows,
    ...resources(app, roles?.(phase)),
    subscriptions: state.subscriptions,
    workerBusy: state.busy,
  }
  // After a file review at the idle checkpoint, after the normal PSS reading. No requested GC during the run.
  if (probe && phase === 'idle' && (cycle - 1) % reviewEvery === 0)
    record.pickers = await probe.read(Math.ceil(cycle / reviewEvery))
  console.log(JSON.stringify(record))
}
try {
  await demo(page)
  if (observe) {
    const { observeSoak } = await import('./picker-probe.mjs')
    probe = await observeSoak(page)
    if (inputs) {
      const { inputRun } = await import('./picker-run.mjs')
      study = await inputRun(app, page, picker)
      if (process.argv[6] === '--measure-roles') {
        const { roleMonitor } = await import('./role-counters.mjs')
        roles = roleMonitor(app.process().pid)
      }
    }
  }
  await sample('start')
  // Anchor the input study to its original schedule. A slow round cannot
  // silently drop the final cycle or progressively synchronize two peers.
  const origin = elapsed()
  while (inputs ? cycle < Math.ceil(duration / cadence) : elapsed() < duration * 1000) {
    began = elapsed()
    cycle++
    if (study) switches = [await study.switchTo('DEMO04')]
    else await page.getByTestId('watch-DEMO04').click()
    await at(page, 'DEMO04', '14:32:08')
    if (study) switches.push(await study.switchTo('DEMO01'))
    else await page.getByTestId('watch-DEMO01').click()
    await at(page, 'DEMO01', '14:32:08')
    const observation = await study?.start()
    await page.getByRole('button', { name: '播放演示', exact: true }).click()
    await advance('14:32:08')
    await sample('playing')
    if ((cycle - 1) % 20 === 0) {
      const instance = (await status()).instance
      const before = await stamp()
      restartChild(session)
      await expect
        .poll(
          async () => {
            try {
              const s = await status()
              return s.instance !== instance && s.subscriptions === 1
            } catch {
              return false
            }
          },
          { timeout: 25000, intervals: [500, 1000] },
        )
        .toBe(true)
      await advance(before)
      restarts++
    } else {
      await advance(await stamp())
    }
    // Keep the stream busy for roughly half the sampling interval and leave
    // time to compare steady single-window idle counters at the same phase.
    const activeSeconds = Math.min(30, Math.max(2, Math.floor(cadence / 2)))
    await page.waitForFunction(
      seconds => {
        const at = document.querySelector('.desktop')?.dataset.at
        return at && at.startsWith('14:32:') && Number(at.slice(-2)) >= 8 + seconds
      },
      activeSeconds,
      { timeout: activeSeconds * 2000 + 9000 },
    )
    await page.getByRole('button', { name: '暂停演示', exact: true }).click()
    await expect.poll(async () => (await status()).subscriptions).toBe(0)
    if (study) updates = await study.stop(observation)
    const now = await stamp()
    assert.match(now, /^14:32:\d{2}$/)
    ticks += Number(now.slice(-2)) - 8
    let child
    if ((cycle - 1) % 5 === 0) {
      await page.locator('#multi-screen').click()
      const opened = app.waitForEvent('window')
      await page.getByRole('button', { name: /新开副窗.*跟随主窗/ }).click()
      child = await opened
      await at(child, 'DEMO01', now)
      secondary++
      await sample('multiple')
    }
    for (const [clock, visible] of [
      ['10:33:01', '提醒刚到'],
      ['10:32:59', '5,598'],
    ]) {
      await moment(page, clock)
      await at(page, 'DEMO01', clock)
      await expect(page.getByTestId('why-panel')).toContainText(visible)
      if (child) await at(child, 'DEMO01', clock)
    }
    await page.getByRole('button', { name: '回到现在', exact: true }).click()
    await at(page, 'DEMO01', now)
    if (child) {
      await at(child, 'DEMO01', now)
      await child.close()
      await expect.poll(() => app.windows().length).toBe(1)
    }
    await moment(page, '盘中 14:32:08')
    await at(page, 'DEMO01', '14:32:08')
    if (reviewFiles && (cycle - 1) % reviewEvery === 0) {
      await reviewLocal()
      await at(page, 'DEMO01', '14:32:08')
      await sample('review')
      await study?.cleanup()
    }
    const next = inputs
      ? origin + Math.min(cycle * cadence, duration) * 1000
      : Math.min(began + cadence * 1000, duration * 1000)
    await delay(Math.max(0, next - elapsed()))
    await sample('idle')
  }
  await sample('end')
  if (probe) afterEnd = await probe.finish(Math.ceil(cycle / reviewEvery))
} finally {
  await study?.cleanup()
  await close()
  await rm(root, { recursive: true, force: true })
}
console.log(
  JSON.stringify({
    phase: 'closed',
    ms: elapsed(),
    cycle,
    restarts,
    secondary,
    ticks,
    ...(afterEnd ? { pickers: afterEnd } : {}),
  }),
)
