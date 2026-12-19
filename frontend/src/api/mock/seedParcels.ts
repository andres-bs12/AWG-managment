import type { Address, Customer, Order, OrderItem } from '../../domain/types'
import { itemCost } from '../../lib/money'
import { arrivalFor, DEFAULT_POST_CONFIG, isCollectionOn, postTrackingUrl } from '../../lib/postShipping'
import { addUtcDays } from '../../lib/time'
import { mockPricing } from './pricing'

/**
 * Mock only: what post.at last said about a parcel (the backend keeps it in post_status_* on the order).
 * `pickupMailedAt`/`deliveryMailedAt`: the customer e-mails that went for this number.
 */
export type MockPostState = {
  statusKey: string | null
  statusDetail?: string | null
  statusPlace?: string | null
  statusAt?: string | null
  deliveredAt?: string | null
  delivery?: 'hand' | 'mailbox' | 'parcel_box' | 'post_office' | 'other' | null
  numberTold?: boolean
  pickupMailedAt?: string | null
  deliveryMailedAt?: string | null
  offCourse?: boolean
}

export type WithMockPost = Order & { postState?: MockPostState | null; postByHandAt?: string | null }

type Demo = {
  name: string
  email?: string
  pets: string[]
  /** Days from today (negative = past). */
  bought: number
  /**
   * The Post day, from a day `postDay` days from today: before today the last collection on or before it (late), from
   * today the first one on or after it that still arrives by the last arrival day.
   */
  postDay: number
  /** Arrival range in days from today, instead of the one the Post rules give. */
  arrival?: [number, number]
  address?: Address | null
  paid?: 'paid' | 'deposit'
  /** With a deposit: what is still due (37 by default). */
  due?: number
  painted?: boolean
  photos?: boolean
  backNameMissing?: boolean
  /** Handed to Post on the last collection day this many days ago or earlier (it is the parcel's Post day). */
  sent?: number
  number?: string
  byHand?: number
  /** Left without a number before 2026-12-19 and closed as delivered by V30. */
  closed?: boolean
  post?: (at: (days: number, hour: number) => string) => MockPostState
}

const dog = (id: string) => `https://images.unsplash.com/photo-${id}?auto=format&fit=max&w=1800`
const PHOTOS = ['1583511655857-d19b40a7a54e', '1548199973-03cce0bbc87b', '1530281700549-e82e7bf110d6', '1552053831-71594a27632d',
  '1543466835-00a7907e9de1', '1583337130417-3346a1be7dee', '1517849845537-4d257902454a', '1574158622682-e40e69881006']
const COLORS = ['red', 'green', 'beige'] as const

/** Fictional customers: every tab and chip of Deliveries has rows in the demo. */
const DEMOS: Demo[] = [
  // To ship
  { name: 'Petra Novak', pets: ['Lola'], bought: -9, postDay: -1, address: { line1: 'Ferrogasse 8/3', postalCode: '1180', city: 'Wien' } },
  { name: 'Jonas Bauer', pets: ['Milo', 'Bruno', 'Kira'], bought: -5, postDay: 0, paid: 'deposit', address: { line1: 'Hauptplatz 5/2', postalCode: '8010', city: 'Graz' } },
  { name: 'Eva Pichler', pets: ['Luna'], bought: -4, postDay: 0, address: null },
  { name: 'Lena Hofer', pets: ['Rex'], bought: -3, postDay: 0, address: { line1: 'Lindengasse 7', postalCode: '4020', city: 'Linz' } },
  { name: 'Sara Lindner', pets: ['Coco'], bought: -3, postDay: 0, address: { line1: 'Maria-Theresien-Straße 18', postalCode: '6020', city: 'Innsbruck' } },
  { name: 'Tobias Gruber', pets: ['Bello', 'Frida'], bought: -2, postDay: 1, address: { line1: 'Alter Platz 11', postalCode: '9020', city: 'Klagenfurt' } },
  { name: 'Julia Steiner', pets: ['Pip'], bought: -2, postDay: 1, paid: 'deposit', due: 29.99, address: { line1: 'Theresiengasse 4', postalCode: '2500', city: 'Baden' } },
  { name: 'Ida Koller', pets: ['Bella'], bought: -2, postDay: 1, painted: false, photos: false, address: { line1: 'Sackstraße 3', postalCode: '8010', city: 'Graz' } },
  { name: 'Maria Huber', pets: ['Kiki'], bought: -1, postDay: 1, painted: false, backNameMissing: true, address: { line1: 'Bahnhofstraße 12', postalCode: '6020', city: 'Innsbruck' } },
  { name: 'Karl Brandt', pets: ['Nemo'], bought: -1, postDay: 4, painted: false, address: { line1: 'Getreidegasse 9', postalCode: '5020', city: 'Salzburg' } },
  // In progress
  { name: 'Tom Leitner', pets: ['Max'], bought: -12, postDay: -8, sent: 8, number: '1801213003485420111800', address: { line1: 'Brünner Straße 20', postalCode: '1210', city: 'Wien' },
    post: at => ({ statusKey: 'readyForPickUp', statusPlace: 'PLZ 1210', statusAt: at(-6, 9), numberTold: true, pickupMailedAt: at(-6, 10) }) },
  { name: 'Anna Weiss', email: '', pets: ['Nala'], bought: -12, postDay: -8, sent: 8, number: '1801213003485420111301', address: { line1: 'Hietzinger Hauptstraße 4', postalCode: '1130', city: 'Wien' },
    post: at => ({ statusKey: 'inDistribution', statusPlace: 'Logistikzentrum Wien', statusAt: at(-5, 7) }) },
  { name: 'Paul Steiner', pets: ['Oscar', 'Lily', 'Rocky'], bought: -7, postDay: -1, sent: 1, number: '1801213003485420123803', arrival: [0, 0], address: { line1: 'Kaiserstraße 2', postalCode: '2380', city: 'Perchtoldsdorf' },
    post: at => ({ statusKey: 'inDelivery', statusPlace: 'Zustellbasis Wien', statusAt: at(0, 8.5), numberTold: true }) },
  { name: 'Sofia Wagner', pets: ['Mimi'], bought: -6, postDay: -1, sent: 1, number: '1801213003485420122010', address: { line1: 'Herrengasse 1', postalCode: '3100', city: 'St. Pölten' },
    post: at => ({ statusKey: 'inDistribution', statusPlace: 'Logistikzentrum NÖ', statusAt: at(0, 7.85), numberTold: true }) },
  { name: 'Nina Roth', pets: ['Paco'], bought: -7, postDay: -2, sent: 2, number: '1801213003485420120001', address: { line1: 'Hauptstraße 30', postalCode: '7000', city: 'Eisenstadt' },
    post: at => ({ statusKey: 'readyForPickUp', statusPlace: 'PLZ 7000', statusAt: at(-1, 11), numberTold: true, pickupMailedAt: at(-1, 12) }) },
  { name: 'Max Egger', pets: ['Toni'], bought: -4, postDay: 0, sent: 0, number: '1801213003485420120002', address: { line1: 'Seestraße 5', postalCode: '9020', city: 'Klagenfurt' },
    post: () => ({ statusKey: null }) },
  // Delivered
  { name: 'Klara Mayer', pets: ['Sammy'], bought: -7, postDay: -2, sent: 2, number: '1801213003485420123804', address: { line1: 'Wiener Straße 12', postalCode: '2380', city: 'Perchtoldsdorf' },
    post: at => ({ statusKey: 'delivered', statusPlace: 'PLZ 2380', statusAt: at(0, 10.67), deliveredAt: at(0, 10.67), delivery: 'hand', numberTold: true, deliveryMailedAt: at(0, 13.67) }) },
  { name: 'Felix Huber', pets: ['Pepper'], bought: -8, postDay: -3, sent: 3, number: '1801213003485420122011', address: { line1: 'Hauptplatz 1', postalCode: '2201', city: 'Gerasdorf' },
    post: at => ({ statusKey: 'delivered', statusPlace: '2201 Gerasdorf', statusAt: at(0, 12.1), deliveredAt: at(0, 12.1), delivery: 'post_office', numberTold: true, deliveryMailedAt: at(0, 12.1) }) },
  { name: 'Mia Schmid', pets: ['Leo'], bought: -8, postDay: -3, sent: 3, number: '1801213003485420123204', address: { line1: 'Badener Straße 3', postalCode: '2320', city: 'Schwechat' },
    post: at => ({ statusKey: 'delivered', statusPlace: 'PLZ 2320', statusAt: at(-1, 14.5), deliveredAt: at(-1, 14.5), delivery: 'mailbox', numberTold: true, deliveryMailedAt: at(-1, 15) }) },
  { name: 'Lisa Wolf', pets: ['Tiger'], bought: -5, postDay: -2, byHand: 1, address: { line1: 'Florianigasse 9', postalCode: '1080', city: 'Wien' } },
  { name: 'Hans Kurz', email: '', pets: ['Bello'], bought: -9, postDay: -4, sent: 4, number: '1801213003485420123205', address: { line1: 'Linzer Straße 40', postalCode: '3002', city: 'Purkersdorf' },
    post: at => ({ statusKey: 'delivered', statusPlace: 'PLZ 3002', statusAt: at(-1, 9.2), deliveredAt: at(-1, 9.2), delivery: 'parcel_box', numberTold: false }) },
  { name: 'Rosa Klein', pets: ['Fips'], bought: -16, postDay: -11, sent: 11, closed: true, address: { line1: 'Mariahilfer Straße 101', postalCode: '1060', city: 'Wien' } },
]

const POST = DEFAULT_POST_CONFIG

/** The last Post collection on or before `date`. */
function collectionOnOrBefore(date: string): string {
  let day = date
  while (!isCollectionOn(day, POST)) day = addUtcDays(day, -1)
  return day
}

/** The demo's Post day for a parcel still at home (see `Demo.postDay`): never one that arrives after the last day. */
function plannedPostDay(today: string, days: number): string {
  const from = addUtcDays(today, days)
  if (days < 0) return inTime(collectionOnOrBefore(from))
  let day = from
  while (!isCollectionOn(day, POST)) day = addUtcDays(day, 1)
  return inTime(day)
}

/** `day`, or the last collection before it that still arrives by the last arrival day (the parcel is then late). */
function inTime(day: string): string {
  let at = day
  while (arrivalFor(at, POST).arrivalTo > POST.lastArrival) at = collectionOnOrBefore(addUtcDays(at, -1))
  return at
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
const latest = (a: string, b: string) => a < b ? a : b

/** An instant in Vienna (winter, UTC+1) `days` from `today` at the decimal hour. */
function viennaInstant(today: string, days: number, hour: number): string {
  const date = addUtcDays(today, days)
  const minutes = Math.round(hour * 60) - 60
  const at = new Date(`${date}T00:00:00Z`)
  at.setUTCMinutes(minutes)
  return at.toISOString()
}

/**
 * Demo Post parcels around `today`, on the Post rules (Tuesday and Friday, nothing arrives after 23 Dec): to ship
 * (ready, late, no address, money due, waiting for photos or the back name), with Austrian Post (on the way, out for
 * delivery, at the post office, stuck) and delivered (each way, and one closed without a number).
 */
export function demoParcels(today: string): { customers: Customer[]; orders: WithMockPost[]; items: OrderItem[] } {
  const customers: Customer[] = []
  const orders: WithMockPost[] = []
  const items: OrderItem[] = []
  const cost = itemCost('custom', true, mockPricing)
  const fee = 5
  DEMOS.forEach((demo, index) => {
    const n = String(index + 1).padStart(2, '0')
    const id = `ord-parcel-${n}`
    const at = (days: number, hour: number) => viennaInstant(today, days, hour)
    customers.push({ id: `cus-parcel-${n}`, name: demo.name, phone: `+43 676 100 20${n}`, email: demo.email ?? `${demo.name.toLowerCase().replace(/\s+/g, '.')}@example.at` })
    // A parcel that left went on a Post day, which is its Post day; one at home waits for the next that arrives in time.
    const sentDay = demo.sent !== undefined ? inTime(collectionOnOrBefore(addUtcDays(today, -demo.sent))) : null
    const postDay = sentDay ?? plannedPostDay(today, demo.postDay)
    const window = arrivalFor(postDay, POST)
    const arrivalFrom = latest(demo.arrival ? addUtcDays(today, demo.arrival[0]) : window.arrivalFrom, POST.lastArrival)
    const arrivalTo = latest(demo.arrival ? addUtcDays(today, demo.arrival[1]) : window.arrivalTo, POST.lastArrival)
    const handed = demo.sent !== undefined || demo.byHand !== undefined
    const sentAt = sentDay ? at(daysBetween(today, sentDay), 9) : null
    const itemIds = demo.pets.map((_, i) => `orn-parcel-${n}-${i + 1}`)
    demo.pets.forEach((pet, i) => {
      const painted = demo.painted !== false || i > 0
      items.push({
        id: itemIds[i], orderId: id, kind: 'custom', marketOrnamentId: null, color: COLORS[(index + i) % COLORS.length], finish: 'shiny', size: 'big',
        petName: pet, withName: true, backName: demo.backNameMissing && i === 0 ? '' : pet.toUpperCase(), note: '', cost,
        productionStatus: painted ? 'finished' : 'not_started',
        photos: demo.photos === false && i === 0 ? [] : [{ id: `pp-${n}-${i}`, name: `${pet.toLowerCase()}.jpg`, dataUrl: dog(PHOTOS[(index + i) % PHOTOS.length]) }],
        formComplete: !(demo.photos === false || demo.backNameMissing) || i > 0,
        handedOver: handed,
        delivery: { kind: 'post', address: demo.address ?? null, deliveryDate: postDay, arrivalFrom, arrivalTo },
      })
    })
    const total = Math.round((cost * demo.pets.length + fee) * 100) / 100
    const deposit = demo.paid === 'deposit'
    const order: WithMockPost = {
      id, customerId: `cus-parcel-${n}`, code: `AWGP${n}X`, trackToken: `trk-parcel-${n}`, formToken: `frm-parcel-${n}`,
      paymentState: deposit ? 'deposit' : 'paid', paymentMethod: 'card', total, amountPaid: deposit ? Math.round((total - (demo.due ?? 37)) * 100) / 100 : total,
      createdAt: at(demo.bought, 10).replace('Z', '').slice(0, 19), itemIds, handedOver: handed, deliveryFee: fee, source: 'web', checkoutStatus: 'confirmed',
      reviewedAt: at(demo.bought, 11),
      handedOverAt: sentDay ? sentAt! : demo.byHand !== undefined ? at(-demo.byHand, 16) : undefined,
      trackingNumber: demo.number ?? null, trackingUrl: postTrackingUrl(demo.number ?? null),
      // Like V30: closed as delivered when it left, the thank-you marked as handled so it never goes.
      postState: demo.closed && sentAt ? { statusKey: 'closed', statusAt: sentAt, deliveredAt: sentAt, delivery: 'other', deliveryMailedAt: at(0, 9) }
        : demo.post ? demo.post(at) : null,
      postByHandAt: demo.byHand !== undefined ? at(-demo.byHand, 16.33) : null,
    }
    orders.push(order)
  })
  return { customers, orders, items }
}
