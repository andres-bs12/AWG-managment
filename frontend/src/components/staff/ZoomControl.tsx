import { useEffect, useId, useRef, type CSSProperties, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react'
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
/** After the mouse leaves, the slider waits this long before it closes. */
const CLOSE_MS = 400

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
  const dragging = useRef<number | null>(null)
  const pressedWith = useRef('')
  const focusSlider = useRef(false)
  const pressInside = useRef(false)
  const level = zoomLevel(percent, minPercent, maxPercent)
  const toPercent = (t: number) => minPercent * Math.exp(Math.min(1, Math.max(0, t)) * Math.log(maxPercent / minPercent))

  useEffect(() => () => window.clearTimeout(closeTimer.current), [])

  // A pending close from an earlier hover never shuts the slider after it was reopened.
  useEffect(() => {
    window.clearTimeout(closeTimer.current)
    if (!open) dragging.current = null
    else if (focusSlider.current) slider.current?.focus()
    focusSlider.current = false
  }, [open])

  const keyboardFocusInside = () => {
    const active = document.activeElement
    if (!active || !box.current?.contains(active)) return false
    try { return active.matches(':focus-visible') } catch { return false }
  }
  const closeSoon = () => {
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => {
      // Keyboard focus or a drag that arrived during the delay keeps it open.
      if (!keyboardFocusInside() && dragging.current === null) onOpenChange(false)
    }, CLOSE_MS)
  }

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
      pressInside.current = Boolean(box.current?.contains(target))
      if (pressInside.current || target?.closest?.('[data-paint-stage]')) return
      onOpenChange(false)
    }
    const onUp = () => { pressInside.current = false }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('pointercancel', onUp, true)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('pointercancel', onUp, true)
      pressInside.current = false
    }
  }, [open, onOpenChange])

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current !== event.pointerId) return
    dragging.current = null
    // Released outside the control with a mouse: close as if it had just left. Hit-tested, because the
    // slider pops up outside the control's own box.
    const hit = document.elementFromPoint(event.clientX, event.clientY)
    const outside = !hit || !box.current?.contains(hit)
    if (event.pointerType === 'mouse' && outside && !keyboardFocusInside()) closeSoon()
  }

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
        // Keyboard focus inside keeps it open: the mouse wandering off is not a request to close.
        if (event.pointerType !== 'mouse' || dragging.current !== null || keyboardFocusInside()) return
        closeSoon()
      }}
      onBlur={(event: FocusEvent<HTMLDivElement>) => {
        // Tabbing out closes it, so it cannot hold the bars on screen.
        if (!open || dragging.current !== null) return
        const next = event.relatedTarget
        if (next instanceof Node && box.current?.contains(next)) return
        // A press inside moves focus nowhere when it lands on something that takes no focus (any
        // button in Safari, the rail): that is still a press on the control, never leaving it.
        if (!next && pressInside.current) return
        onOpenChange(false)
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
          window.clearTimeout(closeTimer.current)
          // Pointing already opened it: a click must not close it again under the mouse.
          if (!keyboard && pressedWith.current === 'mouse' && open) return
          // A key press opens it and moves into the slider once it is visible (see the effect above).
          focusSlider.current = !open && keyboard
          onOpenChange(!open)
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
          onPointerDown={event => {
            if ((event.button !== 0 && event.pointerType === 'mouse') || dragging.current !== null) return
            // Capture can throw for a pointer the browser no longer tracks: the press still sets the level,
            // but without capture its release may never reach the slider, so no drag starts.
            try {
              event.currentTarget.setPointerCapture(event.pointerId)
              dragging.current = event.pointerId
            } catch { dragging.current = null }
            fromPointer(event)
          }}
          onPointerMove={event => { if (dragging.current === event.pointerId) fromPointer(event) }}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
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
