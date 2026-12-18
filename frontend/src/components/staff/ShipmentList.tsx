import { Link } from 'react-router-dom'
import type { ShipmentRow } from '../../domain/types'
import { formatStaffShortDate } from '../../lib/postShipping'
import { shipmentTone, statusMoment } from '../../lib/shipments'
import { StaffText } from './StaffText'
import styles from './ShipmentList.module.css'

type Props = { rows: ShipmentRow[]; delivered?: boolean; from: string }

/** Sent or Delivered Post parcels, each with its post.at state and a link to post.at. */
export function ShipmentList({ rows, delivered = false, from }: Props) {
  return <ul className={styles.list}>
    {rows.map(row => {
      const tone = shipmentTone(row)
      const moment = statusMoment(row)
      return <li key={row.orderId} className={styles.item} data-tone={tone}>
        <Link className={styles.row} to={`/staff/orders/${row.orderId}`} state={{ from }}>
          <span className={styles.head}>
            <strong><StaffText>{`${row.code} · ${row.customerName || 'Customer pending'}`}</StaffText></strong>
            <span className={styles.tag} data-tone={tone}>
              {!row.trackingNumber ? 'No tracking number' : delivered ? 'Delivered' : row.status ?? 'Not scanned yet'}
            </span>
          </span>
          <span className={styles.meta}>
            <StaffText>{[
              row.sentOn ? `Sent ${formatStaffShortDate(row.sentOn)}` : null,
              row.city,
              `${row.ornaments} ${row.ornaments === 1 ? 'ornament' : 'ornaments'}`,
            ].filter(Boolean).join(' · ')}</StaffText>
          </span>
          {moment && <span className={styles.meta}><StaffText>{moment}</StaffText></span>}
        </Link>
        {row.trackingUrl && <a className={styles.track} href={row.trackingUrl} target="_blank" rel="noreferrer">
          {`${row.trackingNumber} · post.at`}
        </a>}
      </li>
    })}
  </ul>
}
