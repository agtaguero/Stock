import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'

export async function compile({ file, asset, name, allowed, stylesheet }) {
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
      lib: { entry: resolve(asset + '.ts'), formats: ['iife'], name },
    },
  })
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(v => v.output)
  assert.equal(outputs.length, 1)
  const bundle = outputs[0]
  assert.ok(bundle.type === 'chunk' && !bundle.imports.length && !bundle.dynamicImports.length)
  assert.deepEqual(Object.keys(bundle.modules).sort(), allowed.map(f => resolve(f)).sort())
  const js = bundle.code.trimEnd()
  assert.doesNotMatch(
    js,
    /<\/script|https?:\/\/|\b(?:fetch|XMLHttpRequest|postMessage|WebSocket|localStorage|sessionStorage|indexedDB|eval)\b/i,
  )
  assert.ok(!js.includes(process.cwd()))
  let template = await readFile(asset + '.html', 'utf8')
  if (stylesheet) {
    const panel = await readFile(stylesheet, 'utf8')
    assert.doesNotMatch(panel, /<\/style|@import|url\s*\(/i)
    assert.equal(template.split('/* __PANEL__ */').length, 2)
    template = template.replace('/* __PANEL__ */', () => panel)
  }
  const css = template.match(/<style>([\s\S]*?)<\/style>/)[1]
  const digest = s => createHash('sha256').update(s).digest('base64')
  const page = template
    .replace('__JS__', digest(js))
    .replace('__CSS__', digest(css))
    .replace(/<script>\s*__BUNDLE__\s*<\/script>/, () => '<script>' + js + '</script>')
  assert.doesNotMatch(page, /__(?:BUNDLE|JS|CSS)__/)
  assert.equal(page.match(/<script>([\s\S]*?)<\/script>/)[1], js)
  if (option === '--write') await writeFile(file, page)
  assert.equal(
    page === (await readFile(file, 'utf8')),
    true,
    'Rebuild the corresponding offline page with --write',
  )
  console.log(name, 'verified', Buffer.byteLength(page), 'bytes', digest(page))
}
