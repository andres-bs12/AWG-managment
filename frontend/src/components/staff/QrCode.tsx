import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import styles from './QrCode.module.css'

export function QrCode({ value, size: requestedSize }: { value: string; size?: number }) {
  const [size] = useState(() => requestedSize ?? Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--size-staff-qr')))
  // The drawn code remembers its value: while a new value is being drawn, the previous order's code is never shown.
  const [code, setCode] = useState<{ value: string; url: string } | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (!value) return
    let cancelled = false
    void QRCode.toDataURL(value, {
      width: Math.max(size, Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--size-staff-qr-render'))),
      margin: 1,
      color: { dark: getComputedStyle(document.documentElement).getPropertyValue('--color-text').trim(), light: getComputedStyle(document.documentElement).getPropertyValue('--color-surface-raised').trim() },
    })
      .then((url) => {
        if (!cancelled) setCode({ value, url })
      })
      .catch(() => {
        if (!cancelled) setCode(null)
      })
    return () => {
      cancelled = true
    }
  }, [value, size])

  const src = value && code?.value === value ? code.url : ''
  if (!src) {
    return <div className={styles.placeholder} style={{ width: size, height: size }} aria-hidden />
  }

  return <>
    <button type="button" className={styles.expand} onClick={() => dialog.current?.showModal()} aria-label="Enlarge customer QR code">
      <img className={styles.img} src={src} alt="QR code for the customer form" width={size} height={size} />
      <span>Tap to enlarge</span>
    </button>
    <dialog data-staff-page ref={dialog} className={styles.dialog} aria-label="Customer form QR code">
      <form method="dialog"><button className={styles.close} autoFocus>Close ×</button></form>
      <h2>Scan to personalise your ornament</h2>
      <img src={src} alt="QR code for the customer form" />
    </dialog>
  </>
}
