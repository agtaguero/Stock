import type { FiveDay } from './fiveMinute'

// Paint the 48 fixed slots. A missing interval has a bottom tick, never a carried close.
export function fiveChart(canvas: HTMLCanvasElement, day: FiveDay, selected: number) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  if (!w || !h) return
  const dpr = Math.min(window.devicePixelRatio || 1, 3)
  canvas.width = Math.round(w * dpr)
  canvas.height = Math.round(h * dpr)
  ctx.scale(canvas.width / w, canvas.height / h)
  const style = getComputedStyle(canvas)
  const color = (key: string) => style.getPropertyValue('--' + key).trim()
  const step = w / 48
  const border = 1 / dpr
  const center = (i: number) => (i + 0.5) * step
  const yTop = 10,
    yBase = h * 0.67
  const min = day.range?.min ?? 0,
    max = day.range?.max ?? 0
  const y = (value: number) =>
    max === min ? (yBase + yTop) / 2 : yTop + ((max - value) / (max - min)) * (yBase - yTop)
  const volumeTop = h * 0.75
  const peak = Math.max(1, ...day.slots.map(s => Number(s?.shares ?? 0n)))
  ctx.fillStyle = color('sea')
  ctx.fillRect(step * day.due, 0, step * (48 - day.due), h)
  ctx.fillStyle = color('axis')
  for (const line of [yTop, (yTop + yBase) / 2, yBase, volumeTop, h - border])
    ctx.fillRect(0, line, w, border)
  ctx.fillStyle = color('line')
  ctx.fillRect(w / 2 - border / 2, 0, border, h)
  ctx.fillStyle = color('focus')
  ctx.globalAlpha = 0.14
  ctx.fillRect(step * selected, 0, step, h)
  ctx.globalAlpha = 1
  for (const [index, bar] of day.slots.entries()) {
    if (index >= day.due) break
    const x = center(index)
    const width = Math.max(step * 0.64, 1.5)
    if (!bar) {
      ctx.fillStyle = color('alert')
      ctx.fillRect(x - width / 2, h - 4, width, 3)
      continue
    }
    if (bar.shares === 0n) {
      ctx.strokeStyle = color('secondary')
      ctx.lineWidth = 1.2
      ctx.beginPath()
      ctx.arc(x, h - 5, Math.min(2.6, width / 2), 0, Math.PI * 2)
      ctx.stroke()
      continue
    }
    const up = bar.last > bar.open
    ctx.fillStyle = color(bar.last === bar.open ? 'secondary' : up ? 'up' : 'down')
    const wick = Math.max(border, Math.min(1.5, width / 4))
    ctx.fillRect(x - wick / 2, y(bar.high), wick, Math.max(1, y(bar.low) - y(bar.high)))
    const top = y(Math.max(bar.open, bar.last))
    const height = Math.max(1.6, Math.abs(y(bar.open) - y(bar.last)))
    // Hollow up bodies also distinguish direction without relying on red/green.
    if (up && width > 3.5 && height > 3.5) {
      ctx.strokeStyle = ctx.fillStyle
      ctx.lineWidth = 1.25
      ctx.fillStyle = color('raised')
      ctx.fillRect(x - width / 2, top, width, height)
      ctx.strokeRect(x - width / 2 + 0.6, top + 0.6, width - 1.2, height - 1.2)
      ctx.fillStyle = color('up')
    } else ctx.fillRect(x - width / 2, top, width, height)
    const volume = ((h - volumeTop - 4) * Number(bar.shares)) / peak
    ctx.globalAlpha = 0.72
    ctx.fillRect(x - width / 2, h - Math.max(volume, 1), width, Math.max(volume, 1))
    ctx.globalAlpha = 1
  }
  ctx.save()
  ctx.setLineDash([3, 3])
  ctx.lineWidth = 1.2
  ctx.strokeStyle = color('focus')
  ctx.beginPath()
  ctx.moveTo(center(selected), 0)
  ctx.lineTo(center(selected), h)
  ctx.stroke()
  ctx.restore()
  const chosen = day.slots[selected]
  if (chosen && chosen.shares) {
    ctx.beginPath()
    ctx.fillStyle = color('focus')
    ctx.arc(center(selected), y(chosen.last), Math.min(4, step * 0.48), 0, Math.PI * 2)
    ctx.fill()
  }
}
