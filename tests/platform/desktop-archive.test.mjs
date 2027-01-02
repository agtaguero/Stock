import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { archive, compareDesktop } from './desktop-archive.mjs'

async function sample(t) {
  const base = await mkdtemp(join(tmpdir(), '观潮 资源-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'build')
  const names = ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html']
  const inputs = new Map(names.map((name, i) => [name, Buffer.from('sample ' + i)]))
  for (const [name, bytes] of inputs) {
    await mkdir(dirname(join(root, name)), { recursive: true })
    await writeFile(join(root, name), bytes)
  }
  const pkg = {
    name: 'example',
    version: '0.1.0',
    main: './out/main/index.js',
    description: 'fixture',
    author: 'test',
    repository: { type: 'git' },
    packageManager: 'pnpm',
  }
  await writeFile(join(root, 'package.json'), JSON.stringify(pkg))
  const file = join(base, 'test.asar')
  await archive.createPackage(root, file)
  return { root, file, pkg, inputs }
}

test('digest covers every output file in lexical order, with a separate digest for the container', async t => {
  const { root, file, inputs } = await sample(t)
  const digest = value => createHash('sha256').update(value).digest('hex')
  const rows = Array.from(inputs, ([name, bytes]) => digest(bytes) + '  ' + name + '\n').join('')
  assert.deepEqual(compareDesktop(file, root), {
    version: '0.1.0',
    files: 3,
    asarSha256: digest(await readFile(file)),
    treeSha256: digest(rows),
  })
})

test('rejects a changed version, missing files and files with the same length but different bytes', async t => {
  const { root, file, pkg } = await sample(t)
  const meta = join(root, 'package.json')
  await writeFile(meta, JSON.stringify({ ...pkg, version: '0.1.1' }))
  assert.throws(() => compareDesktop(file, root), /metadata version/)
  await writeFile(meta, JSON.stringify(pkg))
  const extra = join(root, 'out/main/unexpected.js')
  await writeFile(extra, '')
  assert.throws(() => compareDesktop(file, root), /Different files/)
  await rm(extra)
  const entry = join(root, 'out/preload/index.js')
  await writeFile(entry, 'sample X')
  assert.throws(() => compareDesktop(file, root), /Different bytes/)
  await rm(entry)
  assert.throws(() => compareDesktop(file, root), /Missing local entry point/)
})

test('rejects a build output left outside the archive', async t => {
  const { root, file } = await sample(t)
  await archive.createPackageWithOptions(root, file, { unpack: '**/index.js' })
  assert.throws(() => compareDesktop(file, root), /packed regular file/)
})

test('rechecks integrity when the package at the same path is replaced', async t => {
  const { root, file } = await sample(t)
  compareDesktop(file, root)
  const bytes = await readFile(file)
  const offset = bytes.indexOf('sample 2')
  assert.ok(offset >= 0)
  bytes[offset] ^= 1
  await writeFile(file, bytes)
  assert.throws(() => compareDesktop(file, root), /Invalid archive checksum/)
})

test('the installed-package command verifies a build from a separate directory', async t => {
  const { root, file } = await sample(t)
  const script = join(import.meta.dirname, 'desktop-archive.mjs')
  const options = { encoding: 'utf8', timeout: 15000 }
  const candidate = join(root, 'out/renderer/成交量 #2 %.bin')
  await writeFile(candidate, Buffer.from([0, 0xfe, 0xff, 0x7f]))
  await archive.createPackage(root, file)
  const expected = compareDesktop(file, root)
  assert.equal(expected.files, 4)
  // The first invocation is the CI entry point. The second is the documented
  // manual check, with a different working directory and an explicit build root.
  for (const [cwd, args] of [
    [root, [file]],
    [dirname(root), [file, root]],
  ]) {
    const run = spawnSync(process.execPath, [script, ...args], { ...options, cwd })
    assert.equal(run.status, 0, run.stderr || String(run.error))
    assert.equal(run.stderr, '')
    assert.deepEqual(JSON.parse(run.stdout), expected)
  }
  await writeFile(candidate, Buffer.from([0, 0xfe, 0xff, 0x80]))
  const changed = spawnSync(process.execPath, [script, file, root], { ...options, cwd: dirname(root) })
  assert.equal(changed.status, 1)
  assert.match(changed.stderr, /Different bytes/)
  assert.equal(changed.stdout, '')
})

test('the release and local manifests must contain all seven matching application fields', async t => {
  const { root, file, pkg } = await sample(t)
  const meta = join(root, 'package.json')
  for (const key of Object.keys(pkg)) {
    const incomplete = { ...pkg }
    delete incomplete[key]
    await writeFile(meta, JSON.stringify(incomplete))
    assert.throws(() => compareDesktop(file, root), new RegExp('Missing project field ' + key))
    await writeFile(meta, JSON.stringify({ ...pkg, [key]: 'changed' }))
    assert.throws(() => compareDesktop(file, root), new RegExp('Mismatched desktop metadata ' + key))
  }
  await writeFile(meta, JSON.stringify(pkg))
  assert.equal(compareDesktop(file, root).version, pkg.version)
})
