// Export only a new, schema-checked record. Never archive test-results or the guest filesystem.
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { evidence } from './ci-reporter.ts'

const limit = 32768

function readRecord(folder, vm) {
  const file = join(folder, 'ci-failure.json')
  if (!vm) {
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.size > limit) throw Error('invalid diagnostic')
    return readFileSync(file)
  }
  return execFileSync(
    'sudo',
    [
      'lxc',
      'exec',
      'stock-jammy',
      '--',
      'sudo',
      '-n',
      '-H',
      '-u',
      'ubuntu',
      'head',
      '-c',
      String(limit + 1),
      '/home/ubuntu/stock/test-results/ci-failure.json',
    ],
    { timeout: 8000, maxBuffer: limit, stdio: ['ignore', 'pipe', 'ignore'] },
  )
}

// Draw the allowlisted geometry only. No application pixels or text ever enter the image.
function diagram({ width, height, boxes }) {
  const colors = {
    focus: '#e35016',
    dialog: '#232e45',
    input: '#008377',
    active: '#4f46e5',
    button: '#97a9c0',
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    '<rect fill="#f5f7fa" width="100%" height="100%"/>',
    ...boxes
      .toReversed()
      .map(
        ([kind, x, y, w, h]) =>
          `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" stroke="${colors[kind]}" stroke-width="${kind === 'focus' ? 4 : 1.5}" fill="${colors[kind]}" fill-opacity="${kind === 'dialog' ? 0 : 0.12}"/>`,
      ),
    '</svg>',
  ].join('\n')
}

function collect(folder, destination, vm, summary) {
  const bytes = readRecord(folder, vm)
  if (bytes.length > limit) throw Error('oversized diagnostic')
  const report = evidence.parse(JSON.parse(bytes.toString()))
  const { file, line, status, session, durationMs, layout, steps } = report
  if (!lstatSync(join('tests/e2e', file)).isFile()) throw Error('unknown test')
  const save = (name, content) =>
    writeFileSync(join(destination, name), content, { flag: 'wx', mode: 0o600 })
  save('failure.json', JSON.stringify(report, null, 2) + '\n')
  if (layout) save('window.svg', diagram(layout))
  const recent = steps
    .slice(-6)
    .map(s => `${s.action}${s.line ? ' L' + s.line : ''}${s.failed ? ' ✗' : ''}`)
  summary(
    [
      '### 桌面测试首个失败',
      '',
      `- ${session} · ${status} · 第 ${report.repeat} 次 · ${durationMs} ms`,
      `- 本地复测 \`pnpm ci:repro tests/e2e/${file}:${line} 3\``,
      `- 最近操作 · ${recent.join(' → ') || '未记录'}`,
      layout
        ? `- 主窗 ${layout.width} × ${layout.height} · 弹窗 ${layout.dialogs} · ${layout.focused ? '有焦点' : '无焦点'} · ${layout.busy ? '忙碌' : '未标忙碌'}。图中橙框表示焦点。`
        : '- 窗口状态不可用，仍保留步骤记录。',
      '',
    ].join('\n'),
  )
}

function reproduce(selector, count = '3') {
  if (
    !/^tests\/e2e\/[a-z][a-z0-9-]{0,48}\.spec\.ts:[1-9]\d{0,4}$/.test(selector) ||
    !/^(?:[2-9]|10)$/.test(count)
  ) {
    console.error('用法 pnpm ci:repro tests/e2e/文件.spec.ts:行号 [2–10]')
    return 2
  }
  const dir = mkdtempSync(join(tmpdir(), 'stock-repro-'))
  const output = join(dir, 'run')
  try {
    const env = { ...process.env, STOCK_CI_E2E: 'local' }
    delete env.GUANCHAO_SHOTS
    const child = spawnSync(
      process.execPath,
      [
        'node_modules/@playwright/test/cli.js',
        'test',
        selector.replaceAll('.', '\\.'),
        '--workers=1',
        '--retries=0',
        '--repeat-each=' + count,
        '--output',
        output,
      ],
      { env, stdio: 'inherit' },
    )
    if (child.status !== 0) {
      try {
        collect(output, dir, false, console.log)
        console.log('脱敏记录', dir)
      } catch {
        console.warn('没有可导出的桌面失败记录。')
      }
    }
    return child.status ?? 1
  } finally {
    rmSync(output, { recursive: true, force: true })
    if (!lstatSync(join(dir, 'failure.json'), { throwIfNoEntry: false }))
      rmSync(dir, { recursive: true, force: true })
  }
}

const [mode, selector, count] = process.argv.slice(2)
if (mode === 'repro') {
  process.exitCode = reproduce(selector, count)
} else if (mode === 'export') {
  const summary = text => appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n')
  try {
    const dir = mkdtempSync(join(process.env.RUNNER_TEMP, 'stock-evidence-'))
    collect('test-results', dir, process.env.STOCK_JAMMY_VM === 'true', summary)
    appendFileSync(process.env.GITHUB_OUTPUT, `folder=${dir}\n`)
  } catch {
    summary('桌面步骤失败，未找到合规的首败记录。请查看对应步骤。')
    process.exitCode = 1
  }
} else {
  process.exitCode = 2
}
