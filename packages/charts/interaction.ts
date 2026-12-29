import type { MarketEvent } from '@stock/contracts'
import { seconds } from './axis'

// All distances are CSS pixels in the viewport after zoom. Leave a gap
// between targets, including when the larger text option is in use.
const marker = 26
export interface Pin {
  x: number
  events: MarketEvent[]
}

export function groupPins(
  events: MarketEvent[],
  at: string,
  date: string,
  left: number,
  right: number,
  xTime: (t: number) => number,
) {
  const pins: Pin[] = []
  const ordered = events
    .filter(event => event.time.startsWith(date) && event.time.slice(-8) <= at)
    .sort((a, b) => a.time.localeCompare(b.time))
  for (const event of ordered) {
    const x = xTime(seconds(event.time))
    if (x < left || x > right) continue
    const previous = pins.at(-1)
    if (previous && x - previous.x < marker + 6) previous.events.push(event)
    else pins.push({ x, events: [event] })
  }
  return pins
}

export function markerSize(
  pin: Pin,
  next: Pin | undefined,
  moon: number | null,
  right: number,
  rem: number,
) {
  const { x, events } = pin
  const adjacent = moon !== null && Math.abs(x - moon) < 48
  const nextTarget = Math.min(
    right,
    next?.x ?? Infinity,
    moon !== null && moon > x ? moon - 19 : Infinity,
  )
  const label = Math.round((events.length > 1 ? 8.6 : 7.8) * rem) + 18
  const compact = adjacent || nextTarget - x < label + 4
  return { compact, adjacent, width: compact ? marker : label }
}

// Adjacent alerts can represent a closed minute and a subsequent
// notification. Snap to the notification only when it has already arrived.
export function resolveSeek(
  pins: Pin[],
  x: number,
  xTime: (t: number) => number,
  timeAt: (x: number) => number,
) {
  const nearest = pins
    .flatMap(pin => pin.events)
    .filter(event => event.kind === 'alert' && Math.abs(xTime(seconds(event.time)) - x) <= 4)
  const event = nearest.at(-1)
  return event ? seconds(event.time) : timeAt(x)
}

export function trackLabel(
  width: number,
  rem: number,
  left: number,
  start: number | null,
  moon: number,
  text: string,
) {
  const needed = Math.max(36, rem * (text.length + 0.6))
  const min = left + Math.max(117, rem * 8.2)
  if (start !== null && start >= min && moon - start >= needed + 20) return start + 11
  if (moon + needed + 26 <= width) return Math.max(min, moon + 14)
  return Math.max(min, Math.min(moon, width) - needed - 14)
}
