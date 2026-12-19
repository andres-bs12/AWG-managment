import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { ParcelView } from '../../../lib/shipments'
import { StaffText } from '../StaffText'
import { ParcelPhoto, ParcelTag } from './ParcelBits'
import styles from './Parcels.module.css'

export type ParcelGroup = { key: string; label?: string; late?: boolean; views: ParcelView[] }

type Props = {
  /**
   * `ship`: To ship, one line per parcel (who, state and city, Post day, money, the step only where one is needed).
   * `sent`: In progress and Delivered, with the dates, the tracking link and the e-mail line.
   */
  variant: 'ship' | 'sent'
  /** Column names of a `sent` table: the date column, the arrival column and the last one. */
  labels?: { date: string; arrives: string; last: string }
  groups: ParcelGroup[]
  /** Where the order page goes back to. */
  from: string
  empty: string
  /** Rows with a checkbox (To ship · Ready to send). */
  selection?: { selected: Set<string>; can: (orderId: string) => boolean; toggle: (orderId: string) => void }
  /** The row's next step button or link. */
  action: (view: ParcelView) => ReactNode
}

/**
 * One compact row per parcel under one header row. Columns from a wide container up; on a phone the same cells in two
 * lines.
 */
export function ParcelTable({ variant, labels, groups, from, empty, selection, action }: Props) {
  const steps = new Map(groups.flatMap(group => group.views.map(view => [view.orderId, action(view)] as const)))
  const rows = steps.size
  const selectable = Boolean(selection) || undefined
  // An action column only when a row on screen has a step: never an empty column.
  const withAction = [...steps.values()].some(Boolean) || undefined
  const ship = variant === 'ship'
  return <div className={styles.table} data-variant={variant}>
    {ship ? <div className={styles.shipHead} data-selectable={selectable} data-action={withAction} aria-hidden="true">
      {selection ? <span /> : null}
      <span className={styles.shipHeadWho}>Customer</span><span>Status now</span><span>Post day</span><span>Payment</span>{withAction ? <span /> : null}
    </div> : <div className={styles.head} data-selectable={selectable} aria-hidden="true">
      {selection ? <span /> : null}
      <span>Customer</span><span>Status now</span><span>{labels?.date}</span><span>{labels?.arrives}</span><span>Payment</span><span>{labels?.last}</span>
    </div>}
    {rows === 0 ? <p className={styles.empty}>{empty}</p> : groups.map(group => <section key={group.key} className={styles.group} aria-label={group.label}>
      {group.label ? <h2 className={styles.groupTitle} data-late={group.late || undefined}><StaffText>{`${group.label} · ${group.views.length}`}</StaffText></h2> : null}
      <ul className={styles.rows}>
        {group.views.map(view => {
          const selected = selection?.selected.has(view.orderId) ?? false
          const next = steps.get(view.orderId) ?? null
          const check = selection ? <span className={styles.check}>
            {selection.can(view.orderId) ? <label className={styles.checkLabel}>
              <input type="checkbox" checked={selected} aria-label={`Select ${view.name}, ${view.code}`} onChange={() => selection.toggle(view.orderId)} />
            </label> : null}
          </span> : null
          if (ship) return <li key={view.orderId} className={styles.shipRow} data-selectable={selectable} data-action={withAction} data-selected={selected || undefined}>
            {check}
            <ParcelPhoto url={view.photoUrl} pets={view.pets} more={view.more} />
            {/* One block on a phone (name and money, state and "code · pets", the step); columns from 900 px. */}
            <span className={styles.shipMain}>
              <span className={styles.line}>
                <Link className={styles.name} to={`/staff/orders/${view.orderId}`} state={{ from }}>{view.name}</Link>
                <span className={styles.lineSub}>{`${view.code} · ${view.pets}`}</span>
              </span>
              <span className={styles.shipStatus}>
                <ParcelTag tone={view.tone}>{view.status}</ParcelTag>
                {view.detail ? <span className={styles.city}>{view.detail}</span> : null}
                {/* On a phone the Post day joins this line only when late: the group names the others. */}
                {view.dateLate ? <span className={styles.lateInline} aria-hidden="true">{view.date}</span> : null}
              </span>
              <span className={styles.shipDate} data-late={view.dateLate || undefined}>{view.date}</span>
              <span className={styles.pay} data-due={view.pay.due || undefined}>{view.pay.text}</span>
              {withAction ? <span className={styles.shipAction}>{next}</span> : null}
            </span>
          </li>
          return <li key={view.orderId} className={styles.row} data-selectable={selectable} data-selected={selected || undefined}>
            {check}
            <span className={styles.customer}>
              <ParcelPhoto url={view.photoUrl} pets={view.pets} more={view.more} />
              <span className={styles.who}>
                <Link className={styles.name} to={`/staff/orders/${view.orderId}`} state={{ from }}>{view.name}</Link>
                <span className={styles.sub}><StaffText>{`${view.code} · ${view.pets}`}</StaffText></span>
              </span>
            </span>
            <span className={styles.status}>
              <ParcelTag tone={view.tone}>{view.status}</ParcelTag>
              {view.detail ? <span className={styles.sub}><StaffText>{view.detail}</StaffText></span> : null}
              {view.note ? <span className={styles.note}>{view.note}</span> : null}
            </span>
            <span className={styles.date} data-late={view.dateLate || undefined}>
              <span>{(view.dateLabel ?? labels?.date) ? <span className={styles.cellLabel}>{`${view.dateLabel ?? labels?.date} `}</span> : null}{view.date}</span>
              {view.dateSub ? <span className={styles.sub}>{view.dateSub}</span> : null}
              {view.track ? <a className={styles.track} href={view.track.url} target="_blank" rel="noreferrer" aria-label={`post.at ${view.track.label}, ${view.name}`}>{`${view.track.label} ↗`}</a> : null}
            </span>
            <span className={styles.arrives}><span className={styles.cellLabel}>{labels?.arrives}</span><span>{view.arrives}</span></span>
            <span className={styles.pay} data-due={view.pay.due || undefined}>{view.pay.text}</span>
            <span className={styles.last}>
              {next}
              {view.last ? <span className={styles.lastText} data-warn={view.last.warn || undefined}>{view.last.text}</span> : null}
            </span>
          </li>
        })}
      </ul>
    </section>)}
  </div>
}
