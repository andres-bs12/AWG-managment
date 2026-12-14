import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../ui/Button'
import { ButtonLink } from '../ui/ButtonLink'
import { useLocale } from '../../i18n/LocaleContext'
import dialog from './TrackDialog.module.css'
import styles from './SoldOutDialog.module.css'

type Props = {
  /** The sold-out season's year. */
  season: string
  /** "März 2027": the month pre-orders ship; null when the server gave none. */
  month: string | null
  /** The year the pre-orders are for; null when it is the sold-out season's own year. */
  year: string | null
  onClose: () => void
  onTrack: () => void
}

const FOCUSABLE = 'button, [href]'
const FIRST_ACTION = 'a[href]'

/**
 * Greets a visitor once the season is sold out: the pitch for next year, thanks, and the two ways on.
 * Mount only while it should be visible. Same card as the tracking pop-up.
 */
export function SoldOutDialog({ season, month, year, onClose, onTrack }: Props) {
  const { t } = useLocale()
  const titleId = useId()
  const hintId = useId()
  const cardRef = useRef<HTMLDivElement>(null)
  // After commit, as in TrackDialog: a Suspense fallback carrying the shell marker may still be in the DOM.
  const [host, setHost] = useState<Element | null>(null)
  useLayoutEffect(() => { setHost(document.querySelector('[data-public-shell]') ?? document.body) }, [])

  // Escape closes it wherever the focus is: the pop-up opens by itself, before the visitor has touched it.
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })
  useEffect(() => {
    if (!host) return
    const before = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
    const { overflow } = document.body.style
    document.body.style.overflow = 'hidden'
    const focusTimer = window.setTimeout(() => cardRef.current?.querySelector<HTMLElement>(FIRST_ACTION)?.focus(), 220)
    const onEscape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') closeRef.current() }
    document.addEventListener('keydown', onEscape)
    return () => {
      window.clearTimeout(focusTimer)
      document.removeEventListener('keydown', onEscape)
      document.body.style.overflow = overflow
      if (before?.isConnected) before.focus()
    }
  }, [host])

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab') return
    const nodes = cardRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE)
    if (!nodes || nodes.length === 0) return
    const first = nodes[0]
    const last = nodes[nodes.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }

  if (!host) return null
  return createPortal(
    <div className={dialog.overlay} onKeyDown={onKeyDown}>
      <button type="button" className={dialog.backdrop} aria-label={t('close')} onClick={onClose} />
      <div className={`${dialog.card} ${styles.card}`} ref={cardRef} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={hintId}>
        <div className={dialog.ribbon} aria-hidden="true" />
        <button type="button" className={dialog.close} onClick={onClose} aria-label={t('close')}><span aria-hidden="true">×</span></button>
        <div className={dialog.ornament} aria-hidden="true">
          <span className={dialog.ornamentCap} />
          <span className={dialog.ornamentBody} />
        </div>
        <h2 className={dialog.title} id={titleId}>{year ? t('soldOutPitch', { year }) : t('soldOutPitchPlain')}</h2>
        <p className={`${dialog.hint} ${styles.hint}`} id={hintId}>{month ? t('soldOutBody', { season, month }) : t('soldOutBodyNoDate', { season })}</p>
        <div className={styles.actions}>
          <ButtonLink to="/buy" size="lg" fullWidth onClick={onClose}>{year ? t('preorderCta', { year }) : t('preorderCtaPlain')}</ButtonLink>
          <Button variant="secondary" size="lg" fullWidth onClick={onTrack}>{t('trackCta')}</Button>
        </div>
      </div>
    </div>,
    host,
  )
}
