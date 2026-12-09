import { useCallback, useEffect, useRef, useState } from 'react'

/** Bars leave this long after the last touch, click, key or pointer move on them. */
export const CHROME_IDLE_MS = 3000
/** On arrival the painter reads the order first: a little longer before the first hide. */
export const CHROME_FIRST_MS = 4000
/** Pointing within this distance of the top or bottom edge brings the bars back (mouse only). */
const EDGE_PX = 64
const TIP_KEY = 'awg-paint-tip-seen'

type Reason = 'hover' | 'focus' | 'press' | 'zoom'

function tipSeen() {
  try { return localStorage.getItem(TIP_KEY) === '1' } catch { return true }
}
function rememberTip() {
  try { localStorage.setItem(TIP_KEY, '1') } catch { /* the tip may show again: harmless */ }
}

/**
 * Painting mode: the screen's top and bottom bars float over the photo and step away while the
 * painter works. They come back with a tap on the photo, by pointing at the top or bottom edge with
 * a mouse, or when a bar receives keyboard focus, and they stay while they are pointed at, pressed,
 * focused, while the zoom slider or a dialog is open, or while `hold` is set (an error, a save).
 * `active` is false until there is a photo on screen: without one, the bars simply stay.
 */
export function useImmersiveChrome({ active, hold }: { active: boolean; hold: boolean }) {
  const [shown, setShownState] = useState(true)
  // The kind outlives `tipOn` so the words do not change while the tip fades out.
  const [tipOn, setTipOn] = useState(false)
  const [tipKind, setTipKind] = useState<'tap' | 'point'>('tap')
  const rootRef = useRef<HTMLElement | null>(null)
  const topRef = useRef<HTMLElement | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const shownRef = useRef(true)
  const keep = useRef(new Set<Reason>())
  const timer = useRef(0)
  const tipTimer = useRef(0)
  const lastPointer = useRef<string>('')
  const live = useRef({ active, hold })
  useEffect(() => { live.current = { active, hold } })

  const setShown = useCallback((next: boolean) => {
    shownRef.current = next
    setShownState(next)
  }, [])
  const dialogOpen = () => Boolean(document.querySelector('dialog[open]'))
  const inBarsNow = (node: Node | null) => Boolean(node) && [topRef.current, bottomRef.current].some(bar => bar?.contains(node))

  const hide = useCallback((byGesture = false) => {
    const { active: on, hold: held } = live.current
    // A focused control that is removed, disabled or hidden loses focus without a focusout event.
    if (keep.current.has('focus') && !inBarsNow(document.activeElement)) keep.current.delete('focus')
    // A gesture on the photo overrides pointing and the zoom slider, never focus, a press, a dialog or a hold.
    const blocked = keep.current.has('focus') || keep.current.has('press') || (!byGesture && keep.current.size > 0)
    if (!on || held || blocked || dialogOpen()) return false
    window.clearTimeout(timer.current)
    keep.current.delete('hover')
    setShown(false)
    if (!tipSeen()) {
      rememberTip()
      const mouse = lastPointer.current ? lastPointer.current === 'mouse' : window.matchMedia('(hover: hover) and (pointer: fine)').matches
      setTipKind(mouse ? 'point' : 'tap')
      setTipOn(true)
      window.clearTimeout(tipTimer.current)
      tipTimer.current = window.setTimeout(() => setTipOn(false), 2600)
    }
    return true
  }, [setShown])

  const schedule = useCallback((ms = CHROME_IDLE_MS) => {
    window.clearTimeout(timer.current)
    if (!live.current.active) return
    const tick = () => {
      if (!shownRef.current) return
      if (!hide()) timer.current = window.setTimeout(tick, CHROME_IDLE_MS)
    }
    timer.current = window.setTimeout(tick, ms)
  }, [hide])

  const show = useCallback(() => {
    // The tip only makes sense over the bare photo.
    window.clearTimeout(tipTimer.current)
    setTipOn(false)
    setShown(true)
    schedule()
  }, [schedule, setShown])

  const toggle = useCallback(() => {
    if (shownRef.current) hide(true)
    else show()
  }, [hide, show])

  const gesture = useCallback(() => {
    if (shownRef.current) hide(true)
  }, [hide])

  const setKeep = useCallback((reason: Reason, on: boolean) => {
    if (on === keep.current.has(reason)) return
    if (on) keep.current.add(reason)
    else { keep.current.delete(reason); schedule() }
  }, [schedule])

  // Without a photo, or while held, the bars stay. Once the photo is on screen they leave after a
  // first, longer pause; after a hold they leave after the usual one.
  const wasActive = useRef(false)
  useEffect(() => {
    const arriving = active && !wasActive.current
    wasActive.current = active
    if (!active || hold) {
      window.clearTimeout(timer.current)
      window.clearTimeout(tipTimer.current)
      setTipOn(false)
      setShown(true)
      return
    }
    if (shownRef.current) schedule(arriving ? CHROME_FIRST_MS : CHROME_IDLE_MS)
  }, [active, hold, schedule, setShown])

  useEffect(() => () => { window.clearTimeout(timer.current); window.clearTimeout(tipTimer.current) }, [])

  useEffect(() => {
    const root = rootRef.current
    if (!active || !root) return
    const reasons = keep.current
    const bars = [topRef.current, bottomRef.current].filter((bar): bar is HTMLElement => Boolean(bar))
    const inBars = (node: EventTarget | null) => node instanceof Node && bars.some(bar => bar.contains(node))
    const notePointer = (e: PointerEvent) => { lastPointer.current = e.pointerType }

    // Measured from layout, not hit-testing: a bar still sliding in under a resting pointer counts as pointed at.
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons) return
      const box = root.getBoundingClientRect()
      const fromTop = e.clientY - box.top
      const fromBottom = box.bottom - e.clientY
      if (!shownRef.current) {
        if (fromTop >= EDGE_PX && fromBottom >= EDGE_PX) return
        show()
      }
      // Only the bars themselves keep them: the edge band can be taller than a bar.
      const over = fromTop < (topRef.current?.offsetHeight ?? 0) || fromBottom < (bottomRef.current?.offsetHeight ?? 0)
      if (over) keep.current.add('hover')
      else setKeep('hover', false)
    }
    const onLeave = (e: PointerEvent) => { if (e.pointerType === 'mouse') setKeep('hover', false) }
    const onPress = () => { keep.current.add('press'); show() }
    const onRelease = () => setKeep('press', false)
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement
      // A pointer cannot reach a hidden bar, so focus arriving there comes from a keyboard, a screen
      // reader or a switch: show the bars whatever :focus-visible says.
      let keyboard = !shownRef.current
      if (!keyboard) try { keyboard = target.matches(':focus-visible') } catch { keyboard = false }
      if (keyboard) { keep.current.add('focus'); show() }
    }
    const onFocusOut = (e: FocusEvent) => { if (!inBars(e.relatedTarget)) setKeep('focus', false) }
    const onUse = () => { if (shownRef.current) schedule() }
    // A screen reader activates a control with a click and no pointer press: bring the bars back.
    const onActivate = () => show()

    window.addEventListener('pointerdown', notePointer, true)
    root.addEventListener('pointermove', onMove)
    document.documentElement.addEventListener('pointerleave', onLeave)
    window.addEventListener('pointerup', onRelease)
    window.addEventListener('pointercancel', onRelease)
    for (const bar of bars) {
      bar.addEventListener('pointerdown', onPress)
      bar.addEventListener('focusin', onFocusIn)
      bar.addEventListener('focusout', onFocusOut)
      bar.addEventListener('keydown', onUse)
      bar.addEventListener('input', onUse)
      bar.addEventListener('click', onActivate)
    }
    return () => {
      window.removeEventListener('pointerdown', notePointer, true)
      root.removeEventListener('pointermove', onMove)
      document.documentElement.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('pointerup', onRelease)
      window.removeEventListener('pointercancel', onRelease)
      for (const bar of bars) {
        bar.removeEventListener('pointerdown', onPress)
        bar.removeEventListener('focusin', onFocusIn)
        bar.removeEventListener('focusout', onFocusOut)
        bar.removeEventListener('keydown', onUse)
        bar.removeEventListener('input', onUse)
        bar.removeEventListener('click', onActivate)
      }
      reasons.clear()
    }
  }, [active, schedule, setKeep, show])

  return { shown, tipOn, tipKind, rootRef, topRef, bottomRef, toggle, gesture, setKeep }
}

export type ImmersiveChrome = ReturnType<typeof useImmersiveChrome>
