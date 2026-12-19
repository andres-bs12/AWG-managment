import type { ReactNode } from 'react'
import type { OrderParcel } from '../../../domain/types'
import { formatStaffShortDate } from '../../../lib/postShipping'
import { checkedLabel, deliveredView, inProgressView, toShipView, type ParcelView } from '../../../lib/shipments'
import { StaffText } from '../StaffText'
import { ParcelTag } from './ParcelBits'
import styles from './Parcels.module.css'

type Props = {
  parcel: OrderParcel
  today: string
  /** Opens the staff note of a sent parcel. */
  onNote?: () => void
  /** A parcel at home: "Handed to Post" (asks its number, or By hand). */
  onHandOver?: () => void
  /** A parcel at home: "Change Post day". */
  onChangeDay?: () => void
  /** A parcel with Post: correct its tracking number. */
  onEditNumber?: () => void
  /** Lines of the order page above the actions (the address to copy, the other pickups of a mixed order). */
  children?: ReactNode
}

/**
 * The order page's Post parcel, in the words of Deliveries: the same tag and detail, when it left, the tracking link,
 * when post.at was read, and Call when the customer has to be reached. Before it leaves: ready for which Post day, or
 * what it still waits for, with "Handed to Post" and "Change Post day". Everything about the parcel lives here.
 */
export function ParcelCell({ parcel, today, onNote, onHandOver, onChangeDay, onEditNumber, children }: Props) {
  const shipped = parcel.shipped
  const toShip = parcel.toShip
  let view: ParcelView
  let detail: string | null
  let line: string[]
  if (toShip) {
    view = toShipView(toShip, today)
    detail = toShip.postDay ? `Post day ${formatStaffShortDate(toShip.postDay)}` : null
    line = view.arrives !== '—' ? [`Arrives ${view.arrives}`] : []
  } else if (shipped && parcel.stage === 'delivered') {
    view = deliveredView(shipped, today)
    detail = [view.arrives, view.detail].filter(part => part && part !== '—').join(' · ') || null
    line = [shipped.delivery === 'by_hand' ? null : shipped.sentOn ? `Sent ${formatStaffShortDate(shipped.sentOn)}` : null, view.last?.text ?? null].filter((part): part is string => Boolean(part))
  } else if (shipped) {
    view = inProgressView(shipped, today)
    detail = view.detail
    line = [shipped.sentOn ? `Sent ${formatStaffShortDate(shipped.sentOn)}` : null, view.arrives !== '—' && !view.arrives.startsWith('was') ? `arrives ${view.arrives}` : null,
      view.last?.text ?? null, shipped.checkedAt ? checkedLabel(shipped.checkedAt, today)?.replace('post.at checked', 'checked') ?? null : null]
      .filter((part): part is string => Boolean(part))
  } else return null

  // One sentence: "Sent Tue 16 Dec · pickup e-mail sent Wed 17 Dec · checked 14:00".
  line = line.map((part, index) => index === 0 ? part : part.charAt(0).toLowerCase() + part.slice(1))
  const track = view.track
  const call = view.action?.kind === 'call' ? view.action : null
  // Handed to Post only when painted. Payment holds are the page's call: an open Send-link request still hands over
  // (the money is collected at the counter and the link closes), a Stripe review or web checkout does not.
  const handOver = toShip && toShip.ready ? onHandOver : undefined
  const changeDay = toShip ? onChangeDay : undefined
  // A number is corrected while the parcel travels; a delivered one (or one without a number) keeps what it has.
  const editNumber = shipped && parcel.stage === 'inProgress' && shipped.trackingNumber ? onEditNumber : undefined
  return <div className={styles.cell}>
    <div className={styles.cellLine}>
      <ParcelTag tone={view.tone}>{view.status}</ParcelTag>
      {detail ? <span><StaffText>{detail}</StaffText></span> : null}
    </div>
    {line.length ? <span className={styles.cellMeta}><StaffText>{line.join(' · ')}</StaffText></span> : null}
    {shipped?.note ? <span className={styles.note}>{shipped.note}</span> : null}
    {children}
    {call ? <a className={`${styles.action} ${styles.cellAction}`} href={`tel:${call.tel}`}>{`Call ${call.phone}`}</a> : null}
    {/* The tracking link leads the row of small actions, short and on one line: "…0111800 ↗  Edit number". */}
    {track || handOver || changeDay || editNumber || (shipped && onNote) ? <div className={styles.cellActions}>
      {track ? <a className={styles.trackLink} href={track.url} target="_blank" rel="noreferrer" aria-label={`Track parcel ${track.label}`}>{`${track.label} ↗`}</a> : null}
      {handOver ? <button type="button" className={styles.action} onClick={handOver}>Handed to Post</button> : null}
      {changeDay ? <button type="button" className={styles.quiet} onClick={changeDay}>Change Post day</button> : null}
      {editNumber ? <button type="button" className={styles.quiet} onClick={editNumber}>Edit number</button> : null}
      {shipped && onNote ? <button type="button" className={styles.quiet} onClick={onNote}>{shipped.note ? 'Edit note' : 'Add note'}</button> : null}
    </div> : null}
  </div>
}
