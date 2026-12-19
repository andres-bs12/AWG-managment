import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../../api/client'
import type { PostCollectionWeekday, Shipments, ToShipRow } from '../../domain/types'
import { Button } from '../../components/ui/Button'
import { StaffBackLink } from '../../components/staff/StaffBackLink'
import { StaffText } from '../../components/staff/StaffText'
import { AtPostPanel } from '../../components/staff/parcels/AtPostPanel'
import { DeliveredByYouDialog } from '../../components/staff/parcels/DeliveredByYouDialog'
import { ParcelTable, type ParcelGroup } from '../../components/staff/parcels/ParcelTable'
import parcelStyles from '../../components/staff/parcels/Parcels.module.css'
import {
  canSelect, checkedLabel, deliveredHow, deliveredView, inProgressView, isProblem, parcelLists, toShipChip, toShipGroups, toShipView,
  type DoneChip, type ParcelAction, type ParcelTab, type ParcelView, type ShipChip,
} from '../../lib/shipments'
import { useStaffRefresh } from '../../lib/useStaffRefresh'
import styles from './DeliveriesPage.module.css'

const TABS: { id: ParcelTab; label: string; param: string | null }[] = [
  { id: 'ship', label: 'To ship', param: null },
  { id: 'progress', label: 'In progress', param: 'progress' },
  { id: 'done', label: 'Delivered', param: 'delivered' },
]

/** `ship=sent` is the old In progress (owner alert e-mails link to it); `kind`, `day`, `status` and `mode` are ignored. */
function parseTab(raw: string | null): ParcelTab {
  if (raw === 'sent' || raw === 'progress') return 'progress'
  return raw === 'delivered' ? 'done' : 'ship'
}

const LABELS: Record<Exclude<ParcelTab, 'ship'>, { date: string; arrives: string; last: string }> = {
  progress: { date: 'Sent', arrives: 'Arrives', last: 'Next step · e-mail' },
  done: { date: 'Sent', arrives: 'Delivered', last: 'Thank-you' },
}

const WEEKDAY: Record<PostCollectionWeekday, string> = { monday: 'Mon', tuesday: 'Tue', wednesday: 'Wed', thursday: 'Thu', friday: 'Fri' }
const WEEK: PostCollectionWeekday[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday']

/** "Post days: Tue · Fri", from the Post settings in Stock; null when they could not be read. */
function postDaysLabel(days: PostCollectionWeekday[] | null): string | null {
  if (!days?.length) return null
  return `Post days: ${WEEK.filter(day => days.includes(day)).map(day => WEEKDAY[day]).join(' · ')}`
}

/**
 * Deliveries: Post parcels and the ones the owner brings himself (owner, 2026-12-19). To ship (select and hand them
 * to Post with their numbers, or say you delivered them), In progress (with Austrian Post: what each needs) and
 * Delivered (how each ended). Market pickups have their own page.
 */
export function DeliveriesPage() {
  const version = useStaffRefresh()
  const [params, setParams] = useSearchParams()
  const tab = parseTab(params.get('ship'))
  const query = params.get('q') ?? ''
  const [shipments, setShipments] = useState<Shipments | null>(null)
  const [loadError, setLoadError] = useState('')
  const [reload, setReload] = useState(0)
  const [checking, setChecking] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // The parcels in "At the Post" and "I delivered them", by order: their rows always come from the latest list, so
  // money that became due on another device shows its "paid by" question before the retry.
  const [postIds, setPostIds] = useState<string[] | null>(null)
  const [byYouIds, setByYouIds] = useState<string[] | null>(null)
  const [postDays, setPostDays] = useState<PostCollectionWeekday[] | null>(null)
  const [saved, setSaved] = useState('')
  const tabRefs = useRef<Record<ParcelTab, HTMLButtonElement | null>>({ ship: null, progress: null, done: null })

  /** A new list; a parcel that left To ship meanwhile (sent or cancelled elsewhere) drops out of the panel and dialog. */
  function received(next: Shipments) {
    setShipments(next)
    const still = new Set(next.toShipRows.map(row => row.orderId))
    const prune = (ids: string[] | null) => {
      if (!ids) return ids
      const rest = ids.filter(id => still.has(id))
      return rest.length === ids.length ? ids : rest.length ? rest : null
    }
    setPostIds(prune)
    setByYouIds(prune)
  }

  useEffect(() => {
    let cancelled = false
    api.shipments.list()
      .then(next => { if (!cancelled) { received(next); setLoadError('') } })
      .catch(err => { if (!cancelled) setLoadError(err instanceof Error && err.message ? err.message : 'Could not load the parcels.') })
    return () => { cancelled = true }
  }, [version, reload])

  // The weekly Post days of Stock, for the hint over To ship. Without them the hint stays away (never a guess).
  useEffect(() => {
    let cancelled = false
    api.prices.get().then(prices => { if (!cancelled) setPostDays(prices.postCollectionDays) }).catch(() => { /* no hint */ })
    return () => { cancelled = true }
  }, [version])

  const rowsOf = (ids: string[] | null): ToShipRow[] | null => {
    if (!ids || !shipments) return null
    const rows = ids.map(id => shipments.toShipRows.find(row => row.orderId === id)).filter((row): row is ToShipRow => Boolean(row))
    return rows.length ? rows : null
  }
  const post = rowsOf(postIds)
  const byYou = rowsOf(byYouIds)
  // At the Post stays open (with what was typed) while another tab is looked at; it shows only under To ship.
  const atPost = tab === 'ship' && post !== null

  const today = shipments?.today ?? ''
  const lists = useMemo(() => shipments ? parcelLists(shipments, query) : { ship: [], progress: [], done: [] }, [shipments, query])
  const problems = lists.progress.filter(isProblem).length

  const chipSets = {
    ship: [
      { id: 'ready', label: 'Ready to send', count: lists.ship.filter(row => toShipChip(row) === 'ready').length },
      { id: 'paint', label: 'Still to paint', count: lists.ship.filter(row => toShipChip(row) === 'paint').length },
    ],
    progress: [
      { id: 'all', label: 'All', count: lists.progress.length },
      { id: 'help', label: 'Problems', count: problems },
      { id: 'way', label: 'On the way', count: lists.progress.length - problems },
    ],
    done: [
      { id: 'all', label: 'All', count: lists.done.length },
      { id: 'home', label: 'At home', count: lists.done.filter(row => deliveredHow(row) === 'home').length },
      { id: 'office', label: 'Post office', count: lists.done.filter(row => deliveredHow(row) === 'office').length },
      { id: 'you', label: 'By you', count: lists.done.filter(row => deliveredHow(row) === 'you').length },
    ],
  }[tab]
  const requested = params.get('show')
  const chip = chipSets.some(option => option.id === requested) ? requested! : chipSets[0].id

  const shipRows = lists.ship.filter(row => toShipChip(row) === (chip as ShipChip))
  const selectable = tab === 'ship' && chip === 'ready'
  // Only rows on screen count: the search box can hide a selected row, and it is never sent unseen.
  const chosen = selectable ? shipRows.filter(row => selected.has(row.orderId) && canSelect(row)) : []

  function update(change: Record<string, string | null>, replace = false) {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(change)) {
      if (value === null || value === '') next.delete(key)
      else next.set(key, value)
    }
    // Filters of the old page: never carried into the new tabs.
    for (const key of ['kind', 'day', 'status', 'mode']) next.delete(key)
    setParams(next, { replace })
  }

  function pickTab(id: ParcelTab) {
    update({ ship: TABS.find(option => option.id === id)!.param, show: null })
    setSelected(new Set())
    setSaved('')
  }

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const next = TABS[(index + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]
    pickTab(next.id)
    tabRefs.current[next.id]?.focus()
  }

  function pickChip(id: string) {
    update({ show: id === chipSets[0].id ? null : id }, true)
    setSelected(new Set())
  }

  function toggle(orderId: string) {
    setSelected(current => {
      const next = new Set(current)
      if (next.has(orderId)) next.delete(orderId)
      else next.add(orderId)
      return next
    })
  }

  async function checkPost() {
    setChecking(true)
    setSaved('')
    try {
      received(await api.shipments.check())
      setLoadError('')
    } catch (err) {
      setLoadError(err instanceof Error && err.message ? err.message : 'Could not check post.at.')
    } finally {
      setChecking(false)
    }
  }

  /** After a save, also one where every order failed: the list reloads, so a retry works on what the server has now. */
  function afterSave(savedIds: string[], verb: string, keep: (update: (ids: string[] | null) => string[] | null) => void) {
    if (savedIds.length) {
      const count = savedIds.length
      setSaved(`${verb} · ${count} ${count === 1 ? 'parcel' : 'parcels'}`)
      setSelected(current => new Set([...current].filter(id => !savedIds.includes(id))))
    }
    keep(ids => { const rest = (ids ?? []).filter(id => !savedIds.includes(id)); return rest.length ? rest : null })
    setReload(n => n + 1)
  }

  const from = `/staff/deliveries${params.size ? `?${params}` : ''}`

  function action(view: ParcelView): ReactNode {
    const next: ParcelAction | null = view.action
    if (!next) return null
    switch (next.kind) {
      case 'call': return <a className={parcelStyles.action} href={`tel:${next.tel}`} aria-label={`Call ${next.phone}, ${view.name}`}>Call</a>
      case 'postAt': return <a className={parcelStyles.action} href={next.url} target="_blank" rel="noreferrer" aria-label={`post.at, ${view.name}`}>post.at ↗</a>
      case 'addAddress': return <Link className={parcelStyles.action} to={`/staff/orders/${view.orderId}`} state={{ from }} aria-label={`Add address, ${view.name}`}>Add address</Link>
      case 'formLink': return <Link className={parcelStyles.action} to={`/staff/orders/${view.orderId}`} state={{ from }} aria-label={`Form link, ${view.name}`}>Form link</Link>
    }
  }

  function groups(): ParcelGroup[] {
    if (tab === 'ship') {
      if (chip === 'ready') return toShipGroups(shipRows, today).map(group => ({ key: group.key, label: group.label, late: group.late, views: group.rows.map(row => toShipView(row, today)) }))
      return [{ key: 'paint', views: shipRows.map(row => toShipView(row, today)) }]
    }
    if (tab === 'progress') {
      const rows = lists.progress.filter(row => chip === 'all' || (chip === 'help' ? isProblem(row) : !isProblem(row)))
      // Problems first, the longest waiting on top; then the rest by the day they left.
      const since = (row: typeof rows[number]) => row.statusAt ?? row.sentOn ?? ''
      rows.sort((a, b) => Number(isProblem(b)) - Number(isProblem(a)) || since(a).localeCompare(since(b)))
      return [{ key: 'progress', views: rows.map(row => inProgressView(row, today)) }]
    }
    const rows = lists.done.filter(row => chip === 'all' || deliveredHow(row) === (chip as DoneChip))
    return [{ key: 'done', views: rows.map(row => deliveredView(row, today)) }]
  }

  const emptyText = query.trim() ? `Nothing here for «${query.trim()}».` : ({
    ship: chip === 'ready' ? 'Nothing ready to send.' : 'Nothing left to paint.',
    progress: chip === 'help' ? 'No problems.' : 'No parcels on the way.',
    done: 'No parcels delivered yet.',
  })[tab]

  const counts: Record<ParcelTab, number> = { ship: lists.ship.length, progress: lists.progress.length, done: lists.done.length }
  const hint = tab === 'ship' ? postDaysLabel(postDays) : null

  return <section className={styles.page}>
    <StaffBackLink to="/staff/agenda" label="Agenda" />
    <div className={styles.head}>
      <h1>Deliveries</h1>
      <label className={styles.search}>Search
        <input type="search" value={query} placeholder="Order code, tracking number or name" autoComplete="off" enterKeyHint="search"
          disabled={atPost} onChange={event => { update({ q: event.target.value }, true) }} />
      </label>
    </div>

    <div role="tablist" aria-label="Deliveries" className={styles.tabs}>
      {TABS.map((option, index) => <button key={option.id} ref={node => { tabRefs.current[option.id] = node }} type="button" role="tab" id={`parcels-tab-${option.id}`}
        aria-label={shipments ? [`${option.label} · ${counts[option.id]}`, option.id === 'progress' && problems > 0 ? `${problems} ${problems === 1 ? 'problem' : 'problems'}` : null].filter(Boolean).join(', ') : option.label}
        aria-selected={tab === option.id} aria-controls="parcels-panel" tabIndex={tab === option.id ? 0 : -1} className={styles.tab}
        onClick={() => pickTab(option.id)} onKeyDown={event => onTabKey(event, index)}>
        <span className={styles.tabName}>{option.label}</span>
        {shipments ? <span className={styles.tabMeta}>
          <span className={styles.tabCount}><span className={styles.tabDot}>· </span>{counts[option.id]}</span>
          {/* On a phone only the number, in red beside the count: the tab's name says the rest. */}
          {option.id === 'progress' && problems > 0 ? <span className={styles.warn}><span className={styles.warnText}>{`${problems} ${problems === 1 ? 'problem' : 'problems'}`}</span><span className={styles.warnCount}>{problems}</span></span> : null}
        </span> : null}
      </button>)}
    </div>

    <div role="tabpanel" id="parcels-panel" aria-labelledby={`parcels-tab-${tab}`} className={styles.panel}>
      {loadError ? <div className={styles.error}><p role="alert">{loadError}</p>{!shipments ? <Button tone="staff" onClick={() => setReload(n => n + 1)}>Try again</Button> : null}</div> : null}
      <p className={styles.saved} role="status"><StaffText>{saved}</StaffText></p>
      {shipments && post ? <div hidden={!atPost}>
        <AtPostPanel rows={post} onBack={() => setPostIds(null)}
          onRemove={orderId => { setPostIds(current => { const rest = (current ?? []).filter(id => id !== orderId); return rest.length ? rest : null }); setSelected(current => { const next = new Set(current); next.delete(orderId); return next }) }}
          onSaved={ids => afterSave(ids, 'Handed to Post', setPostIds)} />
      </div> : null}
      {!shipments ? (loadError ? null : <p role="status">Loading deliveries…</p>) : atPost ? null : <>
        <div className={styles.toolbar}>
          <div className={styles.chips}>
            {chipSets.map(option => <button key={option.id} type="button" className={styles.chip} aria-pressed={chip === option.id} onClick={() => pickChip(option.id)}>
              {`${option.label} · ${option.count}`}
            </button>)}
          </div>
          {hint ? <span className={styles.hint}>{hint}</span> : null}
          {tab !== 'ship' ? <span className={styles.checked}>
            <span data-down={shipments.postDown || undefined}>{checking ? 'Checking post.at…' : checkedLabel(shipments.checkedAt, shipments.today, shipments.postDown) ?? 'Not checked yet'}</span>
            <Button tone="staff" variant="ghost" disabled={checking} onClick={() => void checkPost()}>Check now</Button>
          </span> : null}
        </div>
        <ParcelTable variant={tab === 'ship' ? 'ship' : 'sent'} labels={tab === 'ship' ? undefined : LABELS[tab]} groups={groups()} from={from} empty={emptyText} action={action}
          selection={selectable ? { selected, toggle, can: orderId => { const row = shipRows.find(entry => entry.orderId === orderId); return Boolean(row && canSelect(row)) } } : undefined} />
        {chosen.length > 0 ? <div className={parcelStyles.bar} role="group" aria-label="Selected parcels">
          <strong className={parcelStyles.barCount}>{`${chosen.length} selected`}</strong>
          <button type="button" className={parcelStyles.barButton} onClick={() => setSelected(new Set())}>Clear</button>
          <button type="button" className={parcelStyles.barButton} onClick={() => setByYouIds(chosen.map(row => row.orderId))}>{chosen.length === 1 ? 'I delivered it' : 'I delivered them'}</button>
          <button type="button" className={parcelStyles.barButton} data-main="true" onClick={() => { setSaved(''); setPostIds(chosen.map(row => row.orderId)) }}>At the Post</button>
        </div> : null}
      </>}
    </div>

    {byYou ? <DeliveredByYouDialog rows={byYou} onClose={() => setByYouIds(null)}
      onSaved={ids => afterSave(ids, 'Delivered by you', setByYouIds)} /> : null}
  </section>
}
