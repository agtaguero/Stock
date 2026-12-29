import { expect, it } from 'vitest'
import { recoverBounds, windowSize } from '../../apps/desktop/main/windowBounds'

const primary = { x: 0, y: 28, width: 1366, height: 740 }
const left = { x: -1920, y: 0, width: 1920, height: 1080 }
const child = { x: -1600, y: 160, width: 1080, height: 760 }

it('constrains the initial window to the available desktop, including system panels', () => {
  expect(windowSize({ width: 1440, height: 900 }, primary)).toEqual({ width: 1366, height: 740 })
  expect(windowSize({ width: 1440, height: 900 }, left)).toEqual({ width: 1440, height: 900 })
})
it('respects monitors left of the primary until they disappear', () => {
  expect(recoverBounds(child, [primary, left], left)).toBeNull()
  expect(recoverBounds(child, [primary], primary)).toEqual({ x: 143, y: 28, width: 1080, height: 740 })
  expect(recoverBounds(child, [], { ...primary, width: 0 })).toBeNull()
})
it('keeps an accessible title bar and recovers a hidden one after a scale change', () => {
  const offset = { ...child, x: -400, y: 45, width: 800, height: 480 }
  expect(recoverBounds(offset, [primary], primary)).toBeNull()
  expect(recoverBounds({ ...offset, y: -240 }, [primary], primary)).toEqual({
    x: 283,
    y: 158,
    width: 800,
    height: 480,
  })
  expect(recoverBounds({ ...offset, x: 1350 }, [primary], primary)).toEqual({
    x: 283,
    y: 158,
    width: 800,
    height: 480,
  })
})
