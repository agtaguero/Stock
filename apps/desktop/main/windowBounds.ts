import type { Rectangle } from 'electron'

export const minimum = { width: 426, height: 460 }

export function windowSize(wanted: Pick<Rectangle, 'width' | 'height'>, workArea: Rectangle) {
  return {
    width: Math.max(minimum.width, Math.min(wanted.width, workArea.width)),
    height: Math.max(minimum.height, Math.min(wanted.height, workArea.height)),
  }
}

// OS coordinates are device-independent. Negative coordinates are valid.
// Keep an intentionally offset window in place if its title bar remains usable.
export function recoverBounds(bounds: Rectangle, available: Rectangle[], target: Rectangle) {
  const visible = available.some(area => {
    const overlap = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x)
    return (
      overlap >= 160 &&
      bounds.y >= area.y - 8 &&
      bounds.y + 32 <= area.y + area.height &&
      bounds.height <= area.height &&
      bounds.width <= area.width
    )
  })
  if (visible || target.width <= 0 || target.height <= 0) return null
  const size = windowSize(bounds, target)
  return {
    ...size,
    x: target.x + Math.max(0, Math.floor((target.width - size.width) / 2)),
    y: target.y + Math.max(0, Math.floor((target.height - size.height) / 2)),
  }
}
