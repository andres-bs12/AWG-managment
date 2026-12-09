import { useEffect, useId, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { zoomLevel } from '../../lib/usePanZoom'
import styles from './ZoomControl.module.css'

type Props = {
  percent: number
  minPercent: number
  maxPercent: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onZoomIn: () => void
  onZoomOut: () => void
  onFit: () => void
  onSetPercent: (percent: number) => void
}

/** Inset of the slider's rail inside its track, in px (matches --space-2 in the module). */
const RAIL_INSET = 8
const KEY_STEP = 0.05
const PAGE_STEP = 0.2

export function MagnifierIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 4.5 4.5" />
    </svg>
  )
}

/**
 * One button with the zoom level; pointing at it (mouse) or tapping it opens a vertical slider above
 * it, like a video player's volume. A key press on the button opens it and moves into the slider.
 */
export function ZoomControl({ percent, minPercent, maxPercent, open, onOpenChange, onZoomIn, onZoomOut, onFit, onSetPercent }: Props) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const slider = useRef<HTMLDivElement>(null)
  const closeTimer = useRef(0)
  const dragging = useRef(false)
  const pressedWith = useRef('')
  const level = zoomLevel(percent, minPercent, maxPercent)
  const toPercent = (t: number) => minPercent * Math.exp(Math.min(1, Math.max(0, t)) * Math.log(maxPercent / minPercent))

  useEffect(() => () => window.clearTimeout(closeTimer.current), [])

  // Escape or a press elsewhere closes it. A press on the photo is left to the photo's own tap.
  useEffect(() => {
    if (!open) return
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      const inside = box.current?.contains(document.activeElement)
      onOpenChange(false)
      if (inside) button.current?.focus()
    }
    const onDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Element | null
      if (box.current?.contains(target) || target?.closest?.('[data-paint-stage]')) return
      onOpenChange(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown, true)
    }
  }, [open, onOpenChange])

  const fromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    onSetPercent(toPercent((rect.bottom - RAIL_INSET - event.clientY) / Math.max(1, rect.height - 2 * RAIL_INSET)))
  }

  const onSliderKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = ({ ArrowUp: KEY_STEP, ArrowRight: KEY_STEP, ArrowDown: -KEY_STEP, ArrowLeft: -KEY_STEP, PageUp: PAGE_STEP, PageDown: -PAGE_STEP } as Record<string, number>)[event.key]
    if (step !== undefined) { event.preventDefault(); onSetPercent(toPercent(level + step)) }
    else if (event.key === 'Home') { event.preventDefault(); onFit() }
    else if (event.key === 'End') { event.preventDefault(); onSetPercent(maxPercent) }
  }

  return (
    <div
      ref={box}
      className={styles.zoom}
      onPointerEnter={event => { if (event.pointerType === 'mouse') { window.clearTimeout(closeTimer.current); onOpenChange(true) } }}
      onPointerLeave={event => {
        if (event.pointerType !== 'mouse' || dragging.current) return
        closeTimer.current = window.setTimeout(() => onOpenChange(false), 400)
      }}
    >
      <button
        ref={button}
        type="button"
        className={styles.button}
        aria-expanded={open}
        aria-controls={`${id}-zoom`}
        aria-label={`Zoom, ${percent}%`}
        onPointerDown={event => { pressedWith.current = event.pointerType }}
        onClick={event => {
          const keyboard = event.detail === 0
          // Pointing already opened it: a click must not close it again under the mouse.
          if (!keyboard && pressedWith.current === 'mouse' && open) return
          onOpenChange(!open)
          if (!open && keyboard) window.requestAnimationFrame(() => slider.current?.focus())
        }}
      >
        <MagnifierIcon className={styles.icon} />
        <span className={styles.percent}>{percent}%</span>
      </button>
      <div id={`${id}-zoom`} className={styles.pop} data-open={open ? 'true' : 'false'} role="group" aria-label="Zoom controls">
        <button type="button" className={styles.step} aria-label="Zoom in" onClick={onZoomIn}>+</button>
        <div
          ref={slider}
          className={styles.track}
          style={{ '--level': level } as CSSProperties}
          role="slider"
          tabIndex={0}
          aria-label="Zoom"
          aria-orientation="vertical"
          aria-valuemin={minPercent}
          aria-valuemax={maxPercent}
          aria-valuenow={percent}
          aria-valuetext={`${percent}%`}
          onPointerDown={event => { dragging.current = true; event.currentTarget.setPointerCapture(event.pointerId); fromPointer(event) }}
          onPointerMove={event => { if (dragging.current) fromPointer(event) }}
          onPointerUp={() => { dragging.current = false }}
          onPointerCancel={() => { dragging.current = false }}
          onKeyDown={onSliderKey}
        >
          <span className={styles.fill} />
          <span className={styles.knob} />
        </div>
        <button type="button" className={styles.step} aria-label="Zoom out" onClick={onZoomOut}>−</button>
        <button type="button" className={styles.fit} onClick={onFit}>Fit</button>
      </div>
    </div>
  )
}
