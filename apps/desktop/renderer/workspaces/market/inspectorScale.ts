// On a mixed-DPI Wayland move, Chromium can zero the same scroll element
// before the resize event, even when its logical dimensions never changed.
// Keep the last position for this mounted security and tab only.
export function preserveInspectorScroll(panel: HTMLElement) {
  let scale = window.devicePixelRatio
  let position = panel.scrollTop
  function remember() {
    // The reset can be delivered as a scroll before the resize notification.
    if (window.devicePixelRatio === scale) position = panel.scrollTop
  }
  function resize() {
    const next = window.devicePixelRatio
    if (next === scale) return
    scale = next
    if (position > 0 && panel.scrollTop === 0) panel.scrollTop = position
    position = panel.scrollTop
  }
  panel.addEventListener('scroll', remember, { passive: true })
  window.addEventListener('resize', resize)
  return () => {
    window.removeEventListener('resize', resize)
    panel.removeEventListener('scroll', remember)
  }
}
