import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../api/client'
import type { LeftToPaint, LeftToPaintRow } from '../../domain/types'
import { groupLeftToPaint, type LeftToPaintGroup } from '../../lib/leftToPaint'
import { sizeLabel } from '../../lib/ornamentSize'
import { formatStaffShortDate } from '../../lib/postShipping'
import { colorLabel, finishLabel } from '../../lib/stats'
import { formatHour } from '../../lib/time'
import { useStaffRefresh } from '../../lib/useStaffRefresh'
import { Button } from '../../components/ui/Button'
import { StaffBackLink } from '../../components/staff/StaffBackLink'
import { StaffText } from '../../components/staff/StaffText'
import styles from './LeftToPaintPage.module.css'

const STATUS: Record<string, string> = { not_started: 'To paint', in_progress: 'Painting' }
const LATE_STATUS: Record<string, string> = { not_started: 'Not painted', in_progress: 'Not finished' }

function groupTitle(group: LeftToPaintGroup): string {
  if (group.kind === 'unscheduled') return 'No painting time'
  if (group.kind === 'late') return 'Late'
  if (group.kind === 'today') return 'Today'
  return formatStaffShortDate(group.date!)
}

function ornamentText(row: LeftToPaintRow): string {
  const parts = [row.size ? sizeLabel(row.size) : '', row.color ? colorLabel(row.color) : '', row.finish ? finishLabel(row.finish) : '',
    row.backName ? `Name ${row.backName}` : '']
  return parts.filter(Boolean).join(' · ') || 'Ornament'
}

/** When it is painted and when it has to leave: "Thu 3 Dec 10:00–11:00 · Pickup Sun 6 Dec 15:30 · Kurpark Baden". */
function scheduleText(row: LeftToPaintRow, withDate: boolean): string {
  const session = row.paintDate && row.startHour != null && row.endHour != null
    ? `${withDate ? `${formatStaffShortDate(row.paintDate)} ` : ''}${formatHour(row.startHour)}–${formatHour(row.endHour)}`
    : ''
  const day = row.handoffDate ? formatStaffShortDate(row.handoffDate) : ''
  const handoff = row.deliveryKind === 'post'
    ? (day ? `Post ${day}` : 'Post · date pending')
    : row.deliveryKind === 'vienna'
      ? (day ? `Vienna ${day}` : 'Vienna · date pending')
      : day
        ? ['Pickup', day, row.pickupHour != null ? formatHour(row.pickupHour) : ''].filter(Boolean).join(' ') + (row.marketName ? ` · ${row.marketName}` : '')
        : 'Pickup not scheduled'
  return [session, handoff].filter(Boolean).join(' · ')
}

function Media({ row }: { row: LeftToPaintRow }) {
  const [failed, setFailed] = useState(false)
  return <span className={styles.media} aria-hidden="true">
    {row.photoUrl && !failed
      ? <img src={row.photoUrl} alt="" loading="lazy" onError={() => setFailed(true)} />
      : row.color
        ? <span className={styles.swatch} style={{ background: `var(--ornament-${row.color})` }} />
        : null}
  </span>
}

/** Every ornament that still has to be painted, on any day, in the order it has to be dealt with. */
export function LeftToPaintPage() {
  const version = useStaffRefresh()
  const [data, setData] = useState<LeftToPaint | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let active = true
    api.agenda.leftToPaint().then(next => {
      if (active) { setData(next); setError('') }
    }).catch(err => {
      if (active) setError(err instanceof Error && err.message ? err.message : 'Could not load the list.')
    })
    return () => { active = false }
  }, [version, retry])

  const groups = data ? groupLeftToPaint(data.rows, data.today) : []
  const total = data?.rows.length ?? 0

  return <section className={styles.page}>
    <div className={styles.intro}>
      <StaffBackLink to="/staff/agenda" label="Agenda" />
      <h1>Left to paint</h1>
      {!data && !error && <p role="status">Loading…</p>}
      {/* A refresh that fails in the background keeps the list on screen. */}
      {!data && error && <div role="alert" className={styles.problem}><p>{error}</p><Button tone="staff" onClick={() => setRetry(value => value + 1)}>Try again</Button></div>}
      {data && <p className={styles.total} role="status">{total ? `${total} ${total === 1 ? 'ornament' : 'ornaments'}` : 'Nothing left to paint.'}</p>}
    </div>
    {groups.map(group => <section key={group.key} className={styles.group} aria-labelledby={`left-${group.key}`} data-group={group.kind}>
      <h2 id={`left-${group.key}`}>{`${groupTitle(group)} · ${group.rows.length}`}</h2>
      <ul className={styles.list}>
        {group.rows.map(row => <li key={row.itemId}>
          <Link className={styles.row} data-late={row.late ? 'true' : undefined}
            to={`/staff/orders/${row.orderId}`} state={{ from: '/staff/left-to-paint', itemId: row.itemId }}>
            {/* Keyed by the photo: a new or reloaded photo gets a fresh try after one that failed. */}
            <Media key={row.photoUrl ?? 'none'} row={row} />
            <span className={styles.text}>
              {/* The status sits on the title's line only, so the lines below keep the full width on a phone. */}
              <span className={styles.head}>
                <strong><StaffText>{`${row.orderCode} · ${row.customerName || 'Customer pending'}`}</StaffText></strong>
                <span className={styles.tag} data-status={row.productionStatus} data-late={row.late ? 'true' : undefined}>
                  {(row.late ? LATE_STATUS : STATUS)[row.productionStatus] ?? STATUS.not_started}
                </span>
              </span>
              <span className={styles.meta}><StaffText>{ornamentText(row)}</StaffText></span>
              <span className={styles.meta}><StaffText>{scheduleText(row, group.kind === 'late')}</StaffText></span>
              {row.waitingForCustomer && <span className={styles.waiting}>Waiting for customer form</span>}
            </span>
          </Link>
        </li>)}
      </ul>
    </section>)}
  </section>
}
