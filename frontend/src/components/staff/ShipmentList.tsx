import { useState } from 'react'
import type { ShipmentRow } from '../../domain/types'
import {
  deliveredGroups, deliveredLines, dialable, recentGroups, sentGroups, sentLines, shipmentAction, shipmentTag, shipmentTags, shipmentTone,
  type ShipmentGroup,
} from '../../lib/shipments'
import { Button } from '../ui/Button'
import staffButton from '../ui/StaffButton.module.css'
import { SegmentedControl } from '../ui/SegmentedControl'
import { ParcelByHandDialog } from './ParcelByHandDialog'
import { ParcelDialog } from './ParcelDialog'
import { ParcelNumberDialog } from './ParcelNumberDialog'
import { StaffText } from './StaffText'
import styles from './ShipmentList.module.css'

type Props = {
  rows: ShipmentRow[]
  delivered?: boolean
  today: string
  /** The chosen tag (URL `status=`), or null for all. */
  tag: string | null
  onTag: (tag: string | null) => void
  /** Where the order page goes back to. */
  from: string
  /** After a save: `message` is what staff should read above the list. */
  onChanged: (message?: string) => void
}

const ALL = 'all'
const actionClass = [staffButton.btn, staffButton.primary, staffButton.lg, staffButton.staff, styles.action].join(' ')

/**
 * Sent or Delivered Post parcels, one card per person: who, where to, what happened, were they told. A parcel that
 * needs staff is red and carries exactly one button, its next step. The card itself opens the parcel dialog.
 */
export function ShipmentList({ rows, delivered = false, today, tag, onTag, from, onChanged }: Props) {
  // The opened parcel is kept by id and followed through reloads; it closes when the parcel leaves this list.
  const [open, setOpen] = useState<{ id: string; dialog: 'parcel' | 'number' | 'byHand' } | null>(null)
  const [older, setOlder] = useState(false)
  const tags = shipmentTags(rows)
  // A tag that left the list (the parcel moved on) falls back to all: a filter never shows an empty list.
  const picked = tag && tags.some(option => option.tag === tag) ? tag : null
  const shownRows = picked ? rows.filter(row => shipmentTag(row) === picked) : rows
  let groups: ShipmentGroup[]
  let hidden = 0
  if (picked) groups = [{ key: 'filtered', title: '', danger: false, rows: (delivered ? deliveredGroups(shownRows, today) : sentGroups(shownRows)).flatMap(group => group.rows) }]
  else if (delivered) {
    const all = deliveredGroups(shownRows, today)
    const recent = recentGroups(all)
    groups = older ? all : recent.shown
    hidden = older ? 0 : recent.older
  } else groups = sentGroups(shownRows)
  const openRow = open ? rows.find(row => row.orderId === open.id) : undefined
  // The parcel left this list while its dialog was open: forget it, or it would pop back open if the parcel returns.
  if (open && !openRow) setOpen(null)
  const options = [{ value: ALL, label: 'All', hint: String(rows.length) }, ...tags.map(option => ({ value: option.tag, label: option.tag, hint: String(option.count) }))]

  return <>
    {tags.length > 1 && <div className={styles.filter}>
      <SegmentedControl legend="Status" name="ship-status" value={picked ?? ALL} onChange={value => onTag(value === ALL ? null : value)} options={options} />
      <label className={styles.filterSelect}>Status
        <select aria-label="Parcel status" value={picked ?? ALL} onChange={event => onTag(event.target.value === ALL ? null : event.target.value)}>
          {options.map(option => <option key={option.value} value={option.value}>{`${option.label} · ${option.hint}`}</option>)}
        </select>
      </label>
    </div>}
    <div className={styles.groups}>
      {groups.map(group => <section key={group.key} className={styles.group} aria-label={group.title || undefined}>
        {group.title && <h2 data-danger={group.danger || undefined}>{group.title}</h2>}
        <ul className={styles.list}>
          {group.rows.map(row => {
            const tone = shipmentTone(row)
            const lines = delivered ? deliveredLines(row) : sentLines(row, today)
            const action = shipmentAction(row)
            const label = shipmentTag(row)
            const name = row.customerName || row.code
            return <li key={row.orderId} className={styles.item} data-tone={tone} data-action={action ? 'true' : undefined}>
              <div className={styles.person}>
                <button type="button" className={styles.name} aria-label={`${name}, ${label}`} onClick={() => setOpen({ id: row.orderId, dialog: 'parcel' })}>
                  <StaffText>{name}</StaffText>
                </button>
                {row.address && <span className={styles.address}><StaffText>{row.address}</StaffText></span>}
              </div>
              <div className={styles.parcel}>
                {lines.detail && <span className={styles.meta}>{lines.detail}</span>}
                {lines.fact && <span className={styles.meta}><StaffText>{lines.fact}</StaffText></span>}
                {lines.customer && <span className={lines.customer.plain ? styles.notTold : styles.meta}>{lines.customer.text}</span>}
                {row.note && <span className={styles.note}>{row.note}</span>}
              </div>
              <div className={styles.side}>
                <span className={styles.tag} data-tone={tone}>{label}</span>
                {action === 'call' && (dialable(row.phone)
                  ? <a className={actionClass} href={`tel:${dialable(row.phone)}`} aria-label={`Call ${row.phone}, ${name}`}>{`Call ${row.phone}`}</a>
                  : <span className={styles.meta}>No phone</span>)}
                {action === 'postAt' && row.trackingUrl && <a className={actionClass} href={row.trackingUrl} target="_blank" rel="noreferrer" aria-label={`post.at, ${name}`}>post.at ↗</a>}
                {action === 'byHand' && <Button tone="staff" size="lg" className={styles.action} aria-label={`Delivered by hand, ${name}`} onClick={() => setOpen({ id: row.orderId, dialog: 'byHand' })}>By hand</Button>}
              </div>
            </li>
          })}
        </ul>
      </section>)}
    </div>
    {hidden > 0 && <Button tone="staff" variant="secondary" onClick={() => setOlder(true)}>{`Show older · ${hidden}`}</Button>}
    {openRow && open?.dialog === 'parcel' && <ParcelDialog key={openRow.orderId} row={openRow} from={from} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); onChanged() }} />}
    {openRow && open?.dialog === 'byHand' && <ParcelByHandDialog key={openRow.orderId} row={openRow} onClose={() => setOpen(null)}
      onAddNumber={() => setOpen({ id: openRow.orderId, dialog: 'number' })} onSaved={() => { setOpen(null); onChanged('Delivered by hand.') }} />}
    {openRow && open?.dialog === 'number' && <ParcelNumberDialog key={openRow.orderId} row={openRow} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); onChanged('Tracking number saved.') }} />}
  </>
}
