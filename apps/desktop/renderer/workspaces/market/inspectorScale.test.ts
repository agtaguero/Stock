import { afterEach, describe, expect, it, vi } from 'vitest'
import { preserveInspectorScroll } from './inspectorScale'

function setup() {
  const viewport = Object.assign(new EventTarget(), { devicePixelRatio: 2 })
  vi.stubGlobal('window', viewport)
  const panel = Object.assign(new EventTarget(), { scrollTop: 0 })
  const stop = preserveInspectorScroll(panel as HTMLElement)
  const resize = (scale: number) => {
    viewport.devicePixelRatio = scale
    viewport.dispatchEvent(new Event('resize'))
  }
  const scroll = (top: number) => {
    panel.scrollTop = top
    panel.dispatchEvent(new Event('scroll'))
  }
  return { viewport, panel, stop, resize, scroll }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('inspector reading position', () => {
  it('preserves a fractional offset when scale changes and the browser resets it', () => {
    const { scroll, panel, resize, stop } = setup()
    scroll(105.5)
    panel.scrollTop = 0
    resize(1)
    expect(panel.scrollTop).toBe(105.5)
    scroll(61)
    panel.scrollTop = 0
    resize(1.25)
    expect(panel.scrollTop).toBe(61)
    stop()
  })
  it('handles a scale-related scroll notification arriving before resize', () => {
    const { scroll, panel, viewport, resize, stop } = setup()
    scroll(118)
    viewport.devicePixelRatio = 1
    scroll(0)
    resize(1)
    expect(panel.scrollTop).toBe(118)
    stop()
  })
  it('respects a manual return to the top and a nonzero browser position', () => {
    const { scroll, panel, resize, stop } = setup()
    scroll(118)
    scroll(0)
    resize(1)
    expect(panel.scrollTop).toBe(0)
    scroll(85)
    panel.scrollTop = 51
    resize(2)
    expect(panel.scrollTop).toBe(51)
    stop()
  })
  it('leaves a normal resize alone and forgets the previous tab after cleanup', () => {
    const { scroll, panel, resize, stop } = setup()
    scroll(105)
    panel.scrollTop = 0
    resize(2)
    expect(panel.scrollTop).toBe(0)
    stop()
    resize(1)
    expect(panel.scrollTop).toBe(0)
  })
})
