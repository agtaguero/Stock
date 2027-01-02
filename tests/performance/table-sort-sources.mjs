// Keep each experiment reproducible. Never infer the expected digest from the test checkout.
import assert from 'node:assert/strict'

const original = '46cb1ec0463c38343caeef7ceb2656621f94ee6ed11219cf42d927e9e35a5999'
const exact = 'ca8cbe178d592e9f4a0d228bcb240598219987b1be4df7365721a3734fc01eaf'
const lazy = '181eb3921424c045631c8d8395f03463670b676a4d6031b4d1090afeeccdfb6a'

export function sources(flags) {
  if (flags.length === 0) return { a: original, b: exact }
  if (flags.length === 1 && flags[0] === '--p19-11') return { a: original, b: lazy }
  assert.deepEqual(flags, ['--ties'])
  return { a: exact, b: lazy }
}
