import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { Market, MarketDay, OrderItem } from '../../domain/types'
import { addUtcDays, formatDateLabel, formatHour, pickupHourOptions } from '../../lib/time'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { StaffDialog } from './StaffDialog'

type Props = {
  item: OrderItem
  days: MarketDay[]
  markets: Market[]
  today: string
  nowHour: number
  onClose: () => void
  onSaved: () => void
}

/** Staff move one ornament's pickup to another market day and hour, or a Post parcel to another Post day. */
export function ChangeHandoffDialog({ item, days, markets, today, nowHour, onClose, onSaved }: Props) {
  const post = item.delivery.kind === 'post'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const stalls = days
    .flatMap(day => {
      const market = markets.find(row => row.id === day.marketId && row.kind === 'market')
      return market && day.date >= today ? [{ day, market }] : []
    })
    .sort((a, b) => a.day.date.localeCompare(b.day.date) || a.market.name.localeCompare(b.market.name))
  const [dayId, setDayId] = useState(() => stalls.find(row => row.day.id === item.delivery.marketDayId)?.day.id ?? stalls[0]?.day.id ?? '')
  // The list can change while the dialog is open (midnight, a refresh): always act on a day that is in it.
  const chosen = stalls.find(row => row.day.id === dayId) ?? stalls[0]
  const hours = chosen ? pickupHourOptions(chosen.day.openHour, chosen.day.closeHour, chosen.day.date === today ? nowHour : undefined) : []
  const [hourChoice, setHourChoice] = useState<number | null>(item.delivery.pickupHour ?? null)
  // Only a personalised ornament needs an hour (its painting has to be done by then).
  const needsHour = item.kind === 'custom'
  const hour = hourChoice != null && hours.includes(hourChoice) ? hourChoice : needsHour ? hours[0] : undefined

  const [postDays, setPostDays] = useState<string[] | null>(null)
  const [postDate, setPostDate] = useState(item.delivery.deliveryDate ?? '')
  useEffect(() => {
    if (!post) return
    let active = true
    api.shipping.collectionDays(today, addUtcDays(today, 60))
      .then(rows => { if (active) setPostDays(rows.filter(row => row.open).map(row => row.date)) })
      .catch(err => { if (active) { setPostDays([]); setError(err instanceof Error ? err.message : 'Could not load the Post days.') } })
    return () => { active = false }
  }, [post, today])
  const postChoice = postDays?.includes(postDate) ? postDate : postDays?.[0] ?? ''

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

  if (post) return <StaffDialog title="Change Post day" busy={busy} onClose={onClose}>
    {postDays === null ? <p role="status">Loading Post days…</p> : postDays.length === 0 ? (error ? null : <p>No Post day in the next weeks.</p>) : <>
      <Field label="Post day" htmlFor="handoff-post-day">
        <select id="handoff-post-day" value={postChoice} disabled={busy} onChange={event => { setError(''); setPostDate(event.target.value) }}>
          {postDays.map(date => <option key={date} value={date}>{formatDateLabel(date)}</option>)}
        </select>
      </Field>
      <Button tone="staff" size="lg" disabled={busy || postChoice === item.delivery.deliveryDate} onClick={() => void save()}>{busy ? 'Saving…' : 'Save Post day'}</Button>
    </>}
    {error && <p role="alert">{error}</p>}
  </StaffDialog>

  return <StaffDialog title="Change pickup" busy={busy} onClose={onClose}>
    {stalls.length === 0 ? <p>No market day ahead. Add it in Markets first.</p> : <>
      <Field label="Pickup day" htmlFor="handoff-day">
        <select id="handoff-day" value={chosen?.day.id ?? ''} disabled={busy} onChange={event => { setError(''); setDayId(event.target.value) }}>
          {stalls.map(({ day, market }) => <option key={day.id} value={day.id}>{`${formatDateLabel(day.date)} · ${market.name}`}</option>)}
        </select>
      </Field>
      {hours.length === 0 ? <p>This market day is already over.</p> : <Field label="Pickup time" htmlFor="handoff-hour">
        <select id="handoff-hour" value={hour ?? ''} disabled={busy} onChange={event => { setError(''); setHourChoice(event.target.value === '' ? null : Number(event.target.value)) }}>
          {needsHour ? null : <option value="">Any time</option>}
          {hours.map(option => <option key={option} value={option}>{formatHour(option)}</option>)}
        </select>
      </Field>}
      <Button tone="staff" size="lg" disabled={busy || hours.length === 0 || (chosen?.day.id === item.delivery.marketDayId && (hour ?? null) === (item.delivery.pickupHour ?? null))} onClick={() => void save()}>{busy ? 'Saving…' : 'Save pickup'}</Button>
    </>}
    {error && <p role="alert">{error}</p>}
  </StaffDialog>
}
