// Compile the desktop timing rules and a separate touch UI. The output has
// no runtime modules, hosting requirement, linked assets or network requests.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'

const file = 'docs/evidence/p2/book.html'
const asset = 'tests/performance/book-page'
const option = process.argv[2] ?? '--check'
assert.ok(['--check', '--write'].includes(option) && process.argv.length <= 3)
const result = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  envFile: false,
  resolve: { alias: { '@stock/contracts': resolve('packages/contracts/online.ts') } },
  build: {
    target: 'es2022',
    write: false,
    minify: false,
    sourcemap: false,
    lib: { entry: resolve(asset + '.ts'), formats: ['iife'], name: 'StockBookReview' },
  },
})
const outputs = (Array.isArray(result) ? result : [result]).flatMap(v => v.output)
assert.equal(outputs.length, 1)
const bundle = outputs[0]
assert.ok(bundle.type === 'chunk' && !bundle.imports.length && !bundle.dynamicImports.length)
const allowed = [
  'packages/contracts/online.ts',
  asset + '.ts',
  ...['bookInput.ts', 'bookDelay.ts', 'book-template.csv?raw'].map(
    f => 'apps/desktop/renderer/quotes/' + f,
  ),
]
assert.deepEqual(Object.keys(bundle.modules).sort(), allowed.map(f => resolve(f)).sort())
const js = bundle.code.trimEnd()
assert.doesNotMatch(
  js,
  /<\/script|https?:\/\/|\b(?:fetch|XMLHttpRequest|postMessage|WebSocket|localStorage|sessionStorage|indexedDB|eval)\b/i,
)
assert.ok(!js.includes(process.cwd()))
const template = await readFile(asset + '.html', 'utf8')
const css = template.match(/<style>([\s\S]*?)<\/style>/)[1]
const digest = s => createHash('sha256').update(s).digest('base64')
const page = template
  .replace('__JS__', digest(js))
  .replace('__CSS__', digest(css))
  .replace('__BUNDLE__', () => js)
assert.doesNotMatch(page, /__(?:BUNDLE|JS|CSS)__/)
if (option === '--write') await writeFile(file, page)
assert.equal(
  page === (await readFile(file, 'utf8')),
  true,
  'Run node infrastructure/development/book-page.mjs --write',
)
console.log('Book page verified', Buffer.byteLength(page), 'bytes', digest(page))
