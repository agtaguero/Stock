import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8')
export function assemble() {
  const template = read('excerpt.html').replaceAll('\r\n', '\n')
  const source =
    read('filing.mjs') +
    '\n' +
    read('bind.mjs').replace(/^import\s*\{[a-zA-Z,\s]*\}\s*from\s*['"]\.\/filing\.mjs['"];?\s*/m, '')
  if (template.split('__SCRIPT__').length !== 2 || /<\/script/i.test(source) || /^import /m.test(source))
    throw Error('Incomplete or unsafe embedded script')
  const contents = source.replaceAll('\r\n', '\n')
  const page = template.replace('__SCRIPT__', () => contents)
  const part = page.match(/<script type="module">([\s\S]*?)<\/script>/)
  if (!part || template.split('__HASH__').length !== 2) throw Error('Missing script boundary or hash')
  const digest = createHash('sha256').update(part[1], 'utf8').digest('base64')
  return page.replace('__HASH__', digest)
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  writeFileSync(process.argv[2], assemble(), { encoding: 'utf8', flag: 'wx' })
}
