import { ChevronRight } from 'lucide-react'
import type { MarketEvent } from '@stock/contracts'
import { seconds, type Plot } from './axis'
import { trackLabel } from './interaction'
import type { Surface } from './paint'

export interface Track {
  letter: string
  label: string
  text: string
  start?: MarketEvent
  process?: string
  outcome?: { event: MarketEvent; text: string }
}

interface Props {
  tracks: Track[]
  size: Surface
  box: Plot
  xTime: (second: number) => number
  date: string
  at: string
  preview: boolean
  onList: () => void
  onRecord: (event: MarketEvent) => void
}

const short = (e: MarketEvent) => e.time.slice(-8, -3)

export function Tracks({ tracks, size, box, xTime, at, date, preview, onList, onRecord }: Props) {
  const moon = xTime(seconds(at))
  const right = box.x + box.width
  const atX = (e?: MarketEvent) =>
    e && e.time.startsWith(date) && e.time.slice(-8) <= at ? xTime(seconds(e.time)) : null
  const inside = (x: number | null): x is number => x !== null && x >= box.x && x <= right
  const compact = tracks.find(r => r.outcome) ?? tracks.find(r => r.start) ?? tracks[0]!
  return (
    <div className="tracks" data-preview={preview || undefined}>
      {tracks.map(row => {
        const start = atX(row.start)
        const finish = atX(row.outcome?.event)
        // A cropped interval can cross the entire viewport. Never redraw a
        // clipped event at its edge or extend a completed study to the clock.
        const end = Math.min(right, finish ?? moon)
        const left = Math.max(box.x, start ?? Infinity)
        const outcome = inside(finish) && row.outcome
        const endText = outcome ? short(outcome.event) + ' ' + outcome.text : ''
        const room = size.rem * (endText.length - 1) + 24
        const before =
          inside(finish) &&
          (finish + room > size.width || (moon > finish + 6 && moon < finish + room)) &&
          finish - room > box.x + size.rem * 6
        const startVisible = inside(start) && (finish === null || finish - start >= 28)
        const note =
          finish !== null && finish < box.x
            ? '结束于当前视野之前'
            : start !== null && start > right
              ? '开始于当前视野之后'
              : row.text
        const noteX = trackLabel(size.width, size.rem, box.x, startVisible ? start : null, moon, note)
        const firstTarget = Math.min(
          inside(start) ? start : Infinity,
          inside(finish) ? finish : Infinity,
          inside(moon) ? moon : Infinity,
        )
        const shortTitle = firstTarget < box.x + size.rem * (row.label.length + 2.8)
        const node = (e: MarketEvent, x: number, ending = false) => {
          const title = row.letter + ' · ' + e.time.slice(-8) + ' ' + e.title
          return (
            <button
              className={'track-node ' + (ending ? 'finish' : 'start')}
              aria-label={title}
              title={title}
              data-time={e.time.slice(-8)}
              style={{ left: x }}
              onClick={() => onRecord(e)}
            >
              <i aria-hidden />
              {ending && <span className={before ? 'align-end' : ''}>{endText}</span>}
            </button>
          )
        }
        return (
          <div className="track" key={row.letter} data-track={row.letter}>
            <button
              className="track-main"
              onClick={onList}
              aria-label={row.letter + ' ' + row.label + ' · 查看轨道记录'}
            >
              <strong>{row.letter}</strong>
              {!shortTitle && <span>{row.label}</span>}
              {end > left && <i className="track-bar" style={{ left, width: end - left }} />}
              {outcome &&
                startVisible &&
                row.process &&
                row.start &&
                end - start > (before ? room : 0) + size.rem * (row.process.length + 6) + 30 && (
                  <span className="track-text" style={{ left: start + 13 }}>
                    {short(row.start)} {row.process}
                  </span>
                )}
              {!outcome && (
                <span className="track-text truncate" style={{ left: noteX }} title={note}>
                  {note}
                </span>
              )}
            </button>
            {startVisible && row.start && node(row.start, start)}
            {outcome && finish !== null && node(outcome.event, finish, true)}
          </div>
        )
      })}
      <button className="compact-tracks" onClick={onList}>
        <strong>演示轨道</strong>
        <span className="truncate">
          {compact.letter} ·{' '}
          {compact.outcome ? short(compact.outcome.event) + ' ' + compact.outcome.text : compact.text}
        </span>
        <ChevronRight size={14} />
      </button>
      {preview && <span className="track-preview">松开后核对所选时刻的记录</span>}
    </div>
  )
}
