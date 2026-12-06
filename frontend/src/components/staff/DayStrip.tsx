import { useEffect, useRef, useState } from 'react'
import { Button } from '../ui/Button'
import { StaffText } from './StaffText'
import { workloadLabel } from '../../lib/leftToPaint'
import styles from './DayStrip.module.css'

const ICON = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const

export type DayStripOption = {
  value: string
  label: string
  markets?: string
  /** Sessions of this day that were not painted on time: the chip carries a red dot. */
  late?: number
  /** Ornaments still to paint that day: a brush and the number, on the left. */
  toPaint?: number
  /** Pickups, Post parcels and deliveries of that day: a box and the number, on the right. */
  handovers?: number
}

type Props = {
  days: DayStripOption[]
  value: string
  onChange: (date: string) => void
  today?: string
}

export function DayStrip({ days, value, onChange, today }: Props) {
  const trackRef = useRef<HTMLDivElement>(null)
  const hold = useRef<{ id: number; x: number; y: number; timer: number } | null>(null)
  const held = useRef(false)
  const [marketHint, setMarketHint] = useState('')
  const index = Math.max(0, days.findIndex((day) => day.value === value))
  // The row for the numbers exists on every chip or on none, so the days stay the same height.
  const counted = days.some(day => day.toPaint || day.handovers)

  function clearHold() {
    window.clearTimeout(hold.current?.timer)
    hold.current = null
  }

  useEffect(() => clearHold, [])

  useEffect(() => {
    const track = trackRef.current
    if (!track) return
    const centerSelected = () => {
      const selected = track.querySelector('[data-selected="true"]')
      if (!selected) return
      const chip = selected.getBoundingClientRect()
      const offset = chip.left - track.getBoundingClientRect().left + (chip.width - track.clientWidth) / 2
      track.scrollTo({ left: track.scrollLeft + offset, behavior: 'instant' })
    }
    centerSelected()
    const resize = new ResizeObserver(centerSelected)
    resize.observe(track)
    return () => resize.disconnect()
  }, [value])

  useEffect(() => {
    if (!marketHint) return
    const dismiss = () => setMarketHint('')
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') dismiss() }
    window.addEventListener('click', dismiss)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('click', dismiss)
      window.removeEventListener('keydown', escape)
    }
  }, [marketHint])

  function go(delta: number) {
    const next = days[index + delta]
    setMarketHint('')
    if (next) onChange(next.value)
  }

  return (
    <div className={styles.strip}>
      <div className={styles.row}>
        <Button
          className={styles.arrow}
          tone="staff"
          variant="ghost"
          aria-label="Previous day"
          disabled={index <= 0}
          onClick={() => go(-1)}
        >
          ‹
        </Button>
        <div
          ref={trackRef}
          className={styles.track}
          role="group"
          aria-label="Agenda day"
        >
          {days.map((day) => {
            const selected = day.value === value
            const label = day.label.replace(',', '')
            const [weekday, ...dateLabel] = label.split(' ')
            return (
              <button
                key={day.value}
                type="button"
                className={styles.chip}
                aria-pressed={selected}
                aria-current={day.value === today ? 'date' : undefined}
                aria-label={[label, day.markets, day.late ? `${day.late} not painted` : null, workloadLabel(day.toPaint ?? 0, day.handovers ?? 0)].filter(Boolean).join(', ')}
                data-late={day.late ? 'true' : undefined}
                title={day.markets}
                data-selected={selected ? 'true' : 'false'}
                onPointerDown={event => {
                  held.current = false
                  if (!day.markets || event.pointerType === 'mouse' || !event.isPrimary) return
                  clearHold()
                  const markets = day.markets
                  hold.current = {
                    id: event.pointerId, x: event.clientX, y: event.clientY,
                    timer: window.setTimeout(() => {
                      held.current = true
                      setMarketHint(markets)
                    }, 450),
                  }
                }}
                onPointerMove={event => {
                  const active = hold.current
                  if (active?.id === event.pointerId && Math.hypot(event.clientX - active.x, event.clientY - active.y) > 8) clearHold()
                }}
                onPointerUp={clearHold}
                onPointerCancel={clearHold}
                onContextMenu={event => { if (day.markets && (hold.current || held.current)) event.preventDefault() }}
                onClick={event => {
                  if (held.current && event.detail > 0) {
                    event.stopPropagation()
                    return
                  }
                  setMarketHint('')
                  onChange(day.value)
                }}
              >
                {day.late ? <i className={styles.late} aria-hidden="true" /> : null}
                <span>{weekday}</span>
                <strong>{dateLabel.join(' ')}</strong>
                {counted && <span className={styles.counts} aria-hidden="true">
                  {day.toPaint ? <span className={styles.count} data-count="paint" title={`${day.toPaint} to paint`}>
                    <svg {...ICON}><path d="M12.5 11.5 20.5 3.5" /><path d="M10 12c-2.5-.5-4.5 1.5-4.5 4 0 2-1 3.5-2.5 4.5 3.5 1 7 0 8.5-2.5 1.3-2.2.5-5-1.5-6Z" /></svg>
                    {day.toPaint}
                  </span> : null}
                  {day.handovers ? <span className={styles.count} data-count="handover" title={workloadLabel(0, day.handovers)}>
                    <svg {...ICON}><path d="M12 3 3.5 7.5v9L12 21l8.5-4.5v-9L12 3Z" /><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9M7.7 5.3l8.6 4.5" /></svg>
                    {day.handovers}
                  </span> : null}
                </span>}
                {day.markets && <svg className={styles.stall} data-icon="stall" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 7l2-4h8l2 4v2H2V7Zm0 0h12M6 7l1-4m3 4-1-4M4 9v4h8V9M2 13h12" />
                </svg>}
              </button>
            )
          })}
        </div>
        <Button
          className={styles.arrow}
          tone="staff"
          variant="ghost"
          aria-label="Next day"
          disabled={index >= days.length - 1}
          onClick={() => go(1)}
        >
          ›
        </Button>
      </div>
      {marketHint && <p className={styles.marketHint}><StaffText>{marketHint}</StaffText></p>}
    </div>
  )
}
