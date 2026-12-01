import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { Market, MarketDay, OrderItem } from '../../domain/types'
import { addUtcDays, datesInRange, formatDateLabel, formatHour, pickupHourOptions } from '../../lib/time'
import { isWorkingDay } from '../../lib/postShipping'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { SegmentedControl } from '../ui/SegmentedControl'
import { StaffDialog } from './StaffDialog'
import styles from './ChangeHandoffDialog.module.css'

/** How far ahead a Post day can be chosen by hand. */
const POST_DAYS_AHEAD = 30

type Props = {
  item: OrderItem
  days: MarketDay[]
  markets: Market[]
  today: string
  nowHour: number
  /** Opened from a session that moves to this day: the first choice is a handoff on or after it. */
  notBefore?: string
  onClose: () => void
  onSaved: () => void
}

/**
 * Staff move one ornament's pickup to another market day and hour, or a Post parcel to another Post day.
 * A pickup can also become Post and a Post ornament a pickup: a market that is over leaves no pickup day to choose.
 */
export function ChangeHandoffDialog({ item, days, markets, today, nowHour, notBefore, onClose, onSaved }: Props) {
  const wasPost = item.delivery.kind === 'post'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const stalls = days
    .flatMap(day => {
      const market = markets.find(row => row.id === day.marketId && row.kind === 'market')
      return market && day.date >= today ? [{ day, market }] : []
    })
    .sort((a, b) => a.day.date.localeCompare(b.day.date) || a.market.name.localeCompare(b.market.name))
  const [dayId, setDayId] = useState(() => {
    const current = stalls.find(row => row.day.id === item.delivery.marketDayId)
    const wanted = notBefore && !(current && current.day.date >= notBefore) ? stalls.find(row => row.day.date >= notBefore) : current
    return (wanted ?? current ?? stalls[0])?.day.id ?? ''
  })
  // The list can change while the dialog is open (midnight, a refresh): always act on a day that is in it.
  const chosen = stalls.find(row => row.day.id === dayId) ?? stalls[0]
  const hours = chosen ? pickupHourOptions(chosen.day.openHour, chosen.day.closeHour, chosen.day.date === today ? nowHour : undefined) : []
  const [hourChoice, setHourChoice] = useState<number | null>(item.delivery.pickupHour ?? null)
  // Only a personalised ornament needs an hour (its painting has to be done by then).
  const needsHour = item.kind === 'custom'
  const hour = hourChoice != null && hours.includes(hourChoice) ? hourChoice : needsHour ? hours[0] : undefined

  // With no market day ahead a pickup can only become Post, so the dialog opens there.
  const [mode, setMode] = useState<'market' | 'post'>(wasPost || stalls.length === 0 ? 'post' : 'market')
  const post = mode === 'post'
  // Staff may hand a parcel in on any working day; the regular Post collection days are named in the list.
  const [collectionDays, setCollectionDays] = useState<string[] | null>(null)
  // Empty until staff choose: the first choice is the current Post day, or the first one that fits `notBefore`.
  const [postDate, setPostDate] = useState('')
  useEffect(() => {
    if (!post) return
    let active = true
    api.shipping.collectionDays(today, addUtcDays(today, POST_DAYS_AHEAD))
      .then(rows => { if (active) setCollectionDays(rows.filter(row => row.open).map(row => row.date)) })
      // The list still works without them: only the "Post collection" mark is missing.
      .catch(() => { if (active) setCollectionDays([]) })
    return () => { active = false }
  }, [post, today])
  const postDays = collectionDays === null ? null
    : datesInRange(today, addUtcDays(today, POST_DAYS_AHEAD)).filter(date => isWorkingDay(date) || collectionDays.includes(date))
  const currentPost = wasPost ? item.delivery.deliveryDate ?? '' : ''
  const firstPost = notBefore && currentPost < notBefore
    ? postDays?.find(date => date >= notBefore)
    : postDays?.includes(currentPost) ? currentPost : undefined
  const postChoice = postDays?.includes(postDate) ? postDate : firstPost ?? postDays?.[0] ?? ''

  async function save() {
    setBusy(true)
    setError('')
    try {
      await api.orders.changeItemHandoff(item.orderId, item.id, post ? { postDate: postChoice } : { marketDayId: chosen?.day.id, pickupHour: hour })
      onSaved()
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not save. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const kindChoice = (
    <SegmentedControl legend="Hand over by" name="handoff-kind" value={mode}
      onChange={next => { setError(''); setMode(next) }}
      options={[{ value: 'market', label: 'Market pickup' }, { value: 'post', label: 'Post' }]} />
  )

  if (post) return <StaffDialog title="Change Post day" busy={busy} onClose={onClose}>
    {kindChoice}
    {postDays === null ? <p role="status">Loading Post days…</p> : postDays.length === 0 ? <p>No Post day in the next weeks.</p> : <>
      <Field label="Post day" htmlFor="handoff-post-day">
        <select id="handoff-post-day" value={postChoice} disabled={busy} onChange={event => { setError(''); setPostDate(event.target.value) }}>
          {postDays.map(date => <option key={date} value={date}>{collectionDays?.includes(date) ? `${formatDateLabel(date)} · Post collection` : formatDateLabel(date)}</option>)}
        </select>
      </Field>
      <p className={styles.note}>{wasPost ? 'The whole parcel of this order moves. ' : ''}No e-mail is sent; Track shows the new day.</p>
      <Button tone="staff" size="lg" disabled={busy || (wasPost && postChoice === item.delivery.deliveryDate)} onClick={() => void save()}>{busy ? 'Saving…' : 'Save Post day'}</Button>
    </>}
    {error && <p role="alert">{error}</p>}
  </StaffDialog>

  return <StaffDialog title="Change pickup" busy={busy} onClose={onClose}>
    {kindChoice}
    {stalls.length === 0 ? <p>No market day ahead. Add it in Markets first.</p> : <>
      <Field label="Pickup day" htmlFor="handoff-day">
        <select id="handoff-day" value={chosen?.day.id ?? ''} disabled={busy} onChange={event => { setError(''); setDayId(event.target.value) }}>
          {stalls.map(({ day, market }) => <option key={day.id} value={day.id}>{`${formatDateLabel(day.date)} · ${market.name}`}</option>)}
        </select>
      </Field>
      {hours.length === 0 ? <p>This market day is already over.</p> : <Field label="Pickup time" htmlFor="handoff-hour" hint="No e-mail is sent; Track shows the new pickup.">
        <select id="handoff-hour" value={hour ?? ''} disabled={busy} onChange={event => { setError(''); setHourChoice(event.target.value === '' ? null : Number(event.target.value)) }}>
          {needsHour ? null : <option value="">Any time</option>}
          {hours.map(option => <option key={option} value={option}>{formatHour(option)}</option>)}
        </select>
      </Field>}
      <Button tone="staff" size="lg" disabled={busy || hours.length === 0 || (!wasPost && chosen?.day.id === item.delivery.marketDayId && (hour ?? null) === (item.delivery.pickupHour ?? null))} onClick={() => void save()}>{busy ? 'Saving…' : 'Save pickup'}</Button>
    </>}
    {error && <p role="alert">{error}</p>}
  </StaffDialog>
}
