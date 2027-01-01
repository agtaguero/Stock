// Compare a previously authenticated Ubuntu package with a clean local desktop build.
// Keep the parser from the pinned builder. Do not unpack or execute the archive.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const fromBuilder = createRequire(import.meta.resolve('electron-builder'))
export const archive = createRequire(fromBuilder.resolve('app-builder-lib'))('@electron/asar')
const sha = data => createHash('sha256').update(data).digest('hex')

function outputs(root, relative = 'out') {
  const current = join(root, relative)
  assert.ok(lstatSync(current).isDirectory(), 'Expected a build directory')
  return readdirSync(current, { withFileTypes: true }).flatMap(entry => {
    const name = relative + '/' + entry.name
    if (entry.isDirectory()) return outputs(root, name)
    assert.ok(entry.isFile() && !/[\r\n]/.test(name), 'Unexpected build entry')
    return [name]
  })
}

export function compareDesktop(source, buildRoot) {
  const file = resolve(source)
  const root = resolve(buildRoot)
  const expected = outputs(root).sort()
  for (const required of ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html']) {
    assert.ok(expected.includes(required), 'Missing local entry point ' + required)
  }
  archive.uncache(file)
  try {
    const packed = archive
      .listPackage(file)
      .filter(name => !archive.statFile(file, name.slice(1), false).files)
      .map(name => name.slice(1))
      .sort()
    assert.deepEqual(packed, [...expected, 'package.json'], 'Different files in the desktop archive')
    const manifest = createHash('sha256')
    const project = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    for (const name of packed) {
      const item = archive.statFile(file, name, false)
      assert.ok(!item.link && !item.unpacked, 'Expected a packed regular file')
      const data = archive.extractFile(file, name)
      const digest = sha(data)
      assert.equal(data.length, item.size)
      assert.equal(item.integrity?.algorithm, 'SHA256')
      assert.equal(digest, item.integrity.hash, 'Invalid archive checksum for ' + name)
      if (name === 'package.json') {
        const info = JSON.parse(data.toString('utf8'))
        for (const key of [
          'name',
          'version',
          'main',
          'description',
          'author',
          'repository',
          'packageManager',
        ]) {
          assert.ok(Object.hasOwn(project, key), 'Missing project field ' + key)
          assert.deepEqual(info[key], project[key], 'Mismatched desktop metadata ' + key)
        }
      } else {
        assert.ok(readFileSync(join(root, name)).equals(data), 'Different bytes in ' + name)
        manifest.update(digest + '  ' + name + '\n')
      }
    }
    return {
      version: project.version,
      files: expected.length,
      asarSha256: sha(readFileSync(file)),
      treeSha256: manifest.digest('hex'),
    }
  } finally {
    archive.uncache(file)
  }
}

if (import.meta.main) {
  const [, , file, root = '.'] = process.argv
  assert.ok(
    file && process.argv.length <= 4,
    'Usage: node tests/platform/desktop-archive.mjs PATH_TO_ASAR [BUILD_ROOT]',
  )
  console.log(JSON.stringify(compareDesktop(file, root)))
}
