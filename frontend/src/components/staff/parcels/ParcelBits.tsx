import { useState } from 'react'
import type { Tone } from '../../../lib/shipments'
import styles from './Parcels.module.css'

/** The parcel's state in one short tag: red to act, yellow travelling, green done, grey not moving yet. */
export function ParcelTag({ tone, children }: { tone: Tone; children: string }) {
  return <span className={styles.tag} data-tone={tone}>{children}</span>
}

/**
 * The first ornament's reference photo (how staff recognise a parcel), else the first pet's initial; "+N" for the
 * other ornaments in the same parcel.
 */
export function ParcelPhoto({ url, pets, more, large = false }: { url: string | null; pets: string; more: number; large?: boolean }) {
  const [failed, setFailed] = useState(false)
  return <span className={styles.photo} data-large={large || undefined} role="img" aria-label={`Photo of ${pets}`}>
    {url && !failed ? <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} /> : <span aria-hidden="true">{pets.charAt(0).toUpperCase()}</span>}
    {more > 0 ? <span className={styles.more} aria-hidden="true">{`+${more}`}</span> : null}
  </span>
}
