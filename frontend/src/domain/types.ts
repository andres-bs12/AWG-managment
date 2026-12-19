/** Domain types aligned with FigJam Entities (19:2599) and docs/README.md */

import type { MarketFinishKey } from './marketStock'

export type PaymentState = 'unpaid' | 'deposit' | 'paid'
export type PaymentMethod = 'cash' | 'card'
export type OrnamentColor = 'red' | 'grey' | 'green' | 'white' | 'beige'
export type CustomFinish = 'shiny' | 'matte'
/** Personalised ornaments: big 10 cm or medium 8 cm. Finished market pieces have no size. */
export type OrnamentSize = 'big' | 'medium'
export type ItemKind = 'custom' | 'finished'
export type ProductionStatus = 'not_started' | 'in_progress' | 'finished'
export type DeliveryKind = 'market' | 'post' | 'vienna'
export type PostCollectionWeekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday'
export type MarketKind = 'market' | 'home'
/** `shipped`: every Post item of the order was handed to the Post (wins over `delivered`). */
export type TrackStatus = 'preparing' | 'ready' | 'shipped' | 'delivered' | 'cancelled'

export type StaffUser = {
  id: string
  name: string
  email: string
}

export type Customer = {
  id: string
  name: string
  phone: string
  email: string
  /** Staff ticked "No e-mail" (elderly customers): complete without it, nothing is sent. */
  noEmail?: boolean
  /** Staff ticked "No phone". */
  noPhone?: boolean
}

export type Address = {
  line1: string
  line2?: string
  city: string
  postalCode: string
}

export type Photo = {
  id: string
  name: string
  dataUrl: string
}

export type OrderItem = {
  id: string
  orderId: string
  kind: ItemKind
  marketOrnamentId: string | null
  petName: string
  withName: boolean
  color?: OrnamentColor
  finish?: CustomFinish
  size?: OrnamentSize | null
  backName: string
  note: string
  /** Staff-only note; absent from customer-facing views. */
  staffNote?: string
  cost: number
  productionStatus: ProductionStatus
  handedOver?: boolean
  photos: Photo[]
  formComplete: boolean
  delivery: {
    kind: DeliveryKind
    marketId?: string
    marketName?: string | null
    marketDayId?: string
    pickupHour?: number | null
    deliveryDate?: string
    arrivalFrom?: string | null
    arrivalTo?: string | null
    address?: Address | null
  }
}

export type CheckoutStatus = 'pending' | 'review' | 'confirmed'

export type OrderSummary = {
  id: string; code: string; customerName: string; phone: string; createdAt: string
  paymentState: PaymentState; checkoutStatus: CheckoutStatus | null; total: number
  items: number; nextHandoffDate: string | null; handedOver: boolean
  source?: 'stall' | 'web'; status?: 'ACTIVE' | 'CANCELLED'
  soldAtMarketName: string | null
  saleItems: SaleItemPreview[]
  /** Recorded as received; the balance due is total minus this. */
  amountPaid?: number
  /** A paid web order nobody on staff has marked as reviewed yet. */
  needsReview?: boolean
  /** Send link: an online payment is requested and not made yet (painting waits for it). */
  awaitingOnlinePayment?: boolean
  onlinePaymentRequestedAt?: string | null
  /** Send link: a paid online payment staff must check in Stripe. */
  onlinePaymentReview?: boolean
  /** First paint day of a personalised ornament still without photos (not started); in Needs attention 2 days before. */
  photosMissingPaintDate?: string | null
  /** A Post parcel is still to ship and the order has no address yet. */
  postAddressMissing?: boolean
}

export type OnlinePaymentMode = 'full' | 'deposit'

/**
 * Send link: the online payment staff asked a remote customer for, while it is not made. `amountDue` is 0 when a
 * deposit no longer fits a changed total (`depositValid` false): staff sets the amount again.
 */
export type OnlinePayment = {
  mode: OnlinePaymentMode
  amountDue: number
  deposit: number | null
  requestedAt: string | null
  /** Requested more than 48 hours ago and still not paid: the order shows in "Needs attention". */
  overdue: boolean
  depositValid: boolean
  /** A delayed payment (e.g. SEPA) is on its way: staff changes wait for it. Optional for older servers. */
  processing?: boolean
}

/**
 * What the customer's link shows about paying online. `due`: pay `amountDue` now; `changed`: the requested amount no
 * longer fits the order; `settled`: nothing left to pay online; `none`: no online payment requested.
 */
export type PayView = {
  code: string
  /** review: a payment staff must check in Stripe; processing: a delayed method (e.g. SEPA) is on its way. */
  state: 'due' | 'changed' | 'settled' | 'none' | 'review' | 'processing'
  mode: OnlinePaymentMode | null
  amountDue: number
  total: number
  amountPaid: number
  /** Left to pay at pickup after this payment. */
  balanceAfter: number
  /** False while online payment is not set up (Stripe keys missing). */
  available: boolean
}

export type SaleItemPreview = {
  id: string
  kind: ItemKind
  color: OrnamentColor | null
  photoUrl: string | null
  marketOrnamentId: string | null
}

export type SalesFilters = {
  /** `due` is unpaid or deposit. A cancelled order is not a sale: it is listed only under `cancelled`, never under a payment state. */
  state?: PaymentState | 'pending' | 'review' | 'cancelled' | 'due'
  source?: 'stall' | 'web'
  /** Market id: stall sales whose ornaments were sold at that market. */
  market?: string
  from?: string
  to?: string
  query?: string
  page?: number
  size?: number
}
/** `received` sums money taken across every page of the filters (cancelled and unconfirmed web left out). */
/** `due` is what is still to collect on those same sales, `total` what they were sold for and `count` how many they are. */
export type SalesReceived = { card: number; cash: number; other: number; due: number; total: number; count: number }
export type SalesPage = { orders: OrderSummary[]; page: number; size: number; totalElements: number; totalPages: number; received: SalesReceived }

/** Where a web order came from: UTM tags of the link, referring host and first page. Every field is optional. */
export type Attribution = {
  source?: string
  medium?: string
  campaign?: string
  content?: string
  term?: string
  referrerHost?: string
  landingPath?: string
}

export type Order = {
  /** A web pre-order: painted and sent after the season. Absent with older servers. */
  preorder?: boolean
  /** Where a web order came from; null or absent for stall sales and direct visits. */
  attribution?: Attribution | null
  status?: 'ACTIVE' | 'CANCELLED'
  cancelledAt?: string | null
  cancellationReason?: string | null
  checkoutStatus?: CheckoutStatus | null
  source?: 'web' | 'stall'

  id: string
  customerId: string
  code: string
  trackToken: string
  formToken: string
  paymentState: PaymentState
  paymentMethod: PaymentMethod | null
  total: number
  /** Staff discount already taken off `total`; list price = total + discount. */
  discount?: number
  /** Stall market day the sale is counted for (stall sales only). */
  soldOnMarketDayId?: string | null
  soldAtMarketName?: string | null
  amountPaid?: number
  createdAt: string
  itemIds: string[]
  /** True once staff marks market pickup / Post shipping / Vienna handoff as done. Drives Track `delivered`. */
  handedOver: boolean
  handedOverAt?: string
  deliveryFee?: number
  trackingNumber?: string | null
  trackingUrl?: string | null
  paymentReview?: boolean
  /** A paid web order nobody on staff has marked as reviewed yet. */
  needsReview?: boolean
  /** Null on a new web order until staff reviews it; missing means nothing to review. */
  reviewedAt?: string | null
  /** Send link: the online payment requested and not made yet; null otherwise. */
  onlinePayment?: OnlinePayment | null
  /** Send link: a paid online payment staff must check in Stripe ("Mark reviewed" clears it). */
  onlinePaymentReview?: boolean
  /** Append-only payment entries. Older records may not have this field yet. */
  paymentEntries?: PaymentEntry[]
  /** Previously recorded amount from legacy orders without individual receipts. */
  paymentOpeningBalance?: number
}

export type PaymentEntry = {
  id: string
  amount: number
  method: PaymentMethod
  recordedAt: string
}

export type Market = {
  id: string
  name: string
  kind: MarketKind
  totalCost: number
  /** Season bounds for a stall. Null for home painting. */
  startDate: string | null
  finishDate: string | null
  /** Stall number at the market. Null for home painting. */
  stall: number | null
}

export type SaveMarketDayInput = {
  date: string
  openHour: number
  closeHour: number
}

export type SaveMarketInput = {
  id?: string
  name: string
  startDate: string
  finishDate: string
  totalCost: number
  stall: number
  days: SaveMarketDayInput[]
}

export type MarketDay = {
  id: string
  marketId: string
  date: string
  openHour: number
  closeHour: number
  isToday: boolean
}

export type TimeBlock = {
  id: string
  marketDayId: string
  orderItemId: string | null
  startHour: number
  endHour: number
  status: ProductionStatus
}

export type AgendaSlot = {
  held?: boolean
  holdUntil?: string | null
  photoUrl: string | null
  block: TimeBlock
  order: Order | null
  item: OrderItem | null
  customer: Customer | null
}

export type AgendaDelivery = {
  remaining?: number
  paymentState?: PaymentState
  customerName?: string
  color?: OrnamentColor
  finish?: CustomFinish
  size?: OrnamentSize | null
  backName?: string
  orderId: string
  orderCode: string
  itemId: string
  title: string
  productionStatus: ProductionStatus
  handedOver: boolean
  deliveryKind: DeliveryKind
  pickupHour: number | null
  methodLabel: string
  marketId?: string | null
  marketName?: string | null
  marketDayId?: string | null
  timeLabel: string | null
  phone: string
  addressLabel: string | null
  photoUrl?: string
  source?: 'stall' | 'web'
  /** custom = painted to order; finished = ready-made (handed over at once). */
  kind?: ItemKind
  /** Vienna delivery postcode; null for market pickups. */
  postalCode?: string | null
  /** Custom ornament still waiting for the customer's form or photos. */
  waitingForCustomer?: boolean
  total?: number
  amountPaid?: number
}

/**
 * One ornament that still has to be painted, with its paint session (if it has one) and its handoff.
 * The list does not depend on the calendar: it also carries an ornament no Agenda day shows.
 */
export type LeftToPaintRow = {
  itemId: string
  orderId: string
  orderCode: string
  customerName: string
  petName: string
  color?: OrnamentColor | null
  finish?: CustomFinish | null
  size?: OrnamentSize | null
  backName: string
  productionStatus: ProductionStatus
  /** Still waiting for the customer's photos or the name to paint. */
  waitingForCustomer: boolean
  photoUrl: string | null
  /** ISO date of the paint session; null when the ornament has no painting time. */
  paintDate: string | null
  startHour: number | null
  endHour: number | null
  /** Its time is over and it is not painted: the red sessions of the Agenda. */
  late: boolean
  deliveryKind: DeliveryKind
  /** ISO date of the pickup, Post day or Vienna delivery; null when not scheduled. */
  handoffDate: string | null
  pickupHour: number | null
  marketName: string | null
  /** The order's payment. Optional with older servers. */
  paymentState?: PaymentState
  /** The market day of a pickup, to change its hour. Optional with older servers; null for Post and Vienna. */
  handoffMarketDayId?: string | null
}

/**
 * Until when a painted ornament still reaches its customer by Post: `lastPaintDate` is the last day whose painting
 * makes a collection (`collectionDate`) that arrives by `lastArrival`; both null when no day does any more.
 */
export type PostCutoff = { lastPaintDate: string | null; collectionDate: string | null; lastArrival: string }

/** `today` is the Vienna date the rows were read on. `postCutoff` is optional with older servers. */
/**
 * A parcel that left by Post. `status` is post.at's state in staff words ("On the way"), null until post.at knows the
 * number. `attention`: customer not reached, waiting at a post office, stuck or returned. Since 2026-12-19 every parcel
 * with Post has a number; `statusKey: 'closed'` is an older one that left without one, closed as delivered (V30).
 */
/** Why a sent parcel needs someone (backend PostTrackingService.reason). */
export type ShipmentReason = 'pickup' | 'uncollected' | 'stalled' | 'returned' | 'unknown'

export interface ShipmentRow {
  orderId: string
  code: string
  customerName: string
  phone: string | null
  /** One line: street, door, postcode and city. */
  address: string | null
  ornaments: number
  city: string | null
  sentOn: string | null
  trackingNumber: string | null
  trackingUrl: string | null
  statusKey: string | null
  status: string | null
  /** post.at's own line for the last event ("Sendung an Empfänger∗in übergeben"). */
  statusDetail: string | null
  statusPlace: string | null
  statusAt: string | null
  checkedAt: string | null
  deliveredAt: string | null
  /**
   * How a delivered parcel reached the customer. by_hand: the owner brought it himself (no tracking number); other:
   * Post does not say how, or an older parcel closed without a number (statusKey 'closed').
   */
  delivery: 'hand' | 'mailbox' | 'parcel_box' | 'post_office' | 'other' | 'by_hand' | null
  attention: boolean
  reason: ShipmentReason | null
  /** The parcel e-mail the customer got last for this number, and when. */
  mail: 'pickup' | 'delivery' | null
  mailAt: string | null
  /** Staff note on the parcel for anything special. */
  note: string | null
  /** The arrival range the customer was given (min/max over the parcel's ornaments). */
  arrivalFrom: string | null
  arrivalTo: string | null
  /** The customer was e-mailed this tracking number. */
  numberTold: boolean
  /** When the customer was e-mailed that the parcel waits at the post office. */
  pickupMailedAt: string | null
  /**
   * Why the customer was not (or will not be) e-mailed, when the app knows: noEmail (none on file); for a delivered
   * parcel without the thank-you: later (next check), undated (post.at gave no time) or tooOld (learnt too late).
   */
  noMailReason: 'noEmail' | 'later' | 'undated' | 'tooOld' | null
  petNames: string[]
  photoUrl: string | null
  /** When the order was placed. */
  createdAt: string
  /** Balance still open, only when above zero. */
  due: number | null
}

/** A Post parcel still at home (staff only). `itemIds` are exactly the ornaments to hand over. */
export interface ToShipRow {
  orderId: string
  code: string
  customerName: string
  phone: string | null
  itemIds: string[]
  ornaments: number
  petNames: string[]
  photoUrl: string | null
  createdAt: string
  postDay: string | null
  late: boolean
  /** Every ornament still to ship is painted. */
  ready: boolean
  preorder: boolean
  waitingForPhotos: boolean
  waitingForName: boolean
  addressMissing: boolean
  /** "street, door · PLZ city" */
  address: string | null
  /** "PLZ city" */
  city: string | null
  arrivalFrom: string | null
  arrivalTo: string | null
  due: number | null
  /** An online payment is requested and not settled, or a paid one waits for a check in Stripe. */
  paymentPending: boolean
}

/**
 * Post parcels for Deliveries: `toShipRows` (still to reach the customer), `sent` (with Austrian Post) and
 * `delivered`. `lateToShip` counts orders whose Post day passed and are still at home.
 */
export interface Shipments {
  today: string
  lateToShip: number
  checkedAt: string | null
  /** post.at has not answered for several checks: the states may be old. */
  postDown: boolean
  sent: ShipmentRow[]
  delivered: ShipmentRow[]
  toShipRows: ToShipRow[]
}

/** The Post parcel of one order for the staff order page (null without a Post ornament). */
export interface OrderParcel {
  stage: 'toShip' | 'inProgress' | 'delivered'
  toShip: ToShipRow | null
  shipped: ShipmentRow | null
}

export type LeftToPaint = { today: string; rows: LeftToPaintRow[]; postCutoff?: PostCutoff | null }

export type AgendaDay = {
  marketDay: MarketDay
  market: Market
  slots: AgendaSlot[]
  deliveries: AgendaDelivery[]
  markets?: Market[]
  marketDays?: MarketDay[]
  paintingMarketId?: string | null
  paintingMarketName?: string | null
}

export type TrackItemView = {
  color?: OrnamentColor
  finish?: CustomFinish
  size?: OrnamentSize | null
  cost?: number
  petName: string
  kind: ItemKind
  productionStatus: ProductionStatus
  withName: boolean
  backName: string
  deliveryKind?: DeliveryKind
  arrivalFrom?: string | null
  arrivalTo?: string | null
  handedOver?: boolean
}

/**
 * Structured handoff info so the UI can localise it. `market` means "collect at the stall";
 * `post` means Austrian Post shipping; `vienna` is legacy Vienna hand delivery;
 * `unknown` covers orders whose handoff has not been scheduled yet.
 */
export type TrackWhen = {
  kind: 'market' | 'post' | 'vienna' | 'unknown'
  /** ISO date of the handoff day (or Post collection day), when known. */
  date: string | null
  /** Estimated arrival window for Post shipping. */
  arrivalFrom?: string | null
  arrivalTo?: string | null
  /** A pre-order that has not left yet: show the month of `date`, not the arrival window. */
  preorder?: boolean
  /** Decimal hour for pickup or the start of the Vienna delivery window. */
  fromHour: number | null
  /** End of the Vienna delivery window; absent/null for market pickup. */
  toHour?: number | null
  marketName: string | null
  /** Decimal hour the stall packs up that day. */
  untilHour: number | null
}

export type TrackView = {
  total?: number
  paymentState?: PaymentState
  code: string
  status: TrackStatus
  customerName: string
  items: TrackItemView[]
  delivery: OrderItem['delivery']
  when: TrackWhen
  /** Post parcel link built by the server; null without a parcel number. */
  trackingUrl?: string | null
  /** Stall discount (list price minus what was charged). Item costs are list prices; total is net of it. */
  discount?: number
  /** Where the Post parcel is, from post.at; absent before the first scan or without a number. */
  parcelState?: 'onTheWay' | 'outForDelivery' | 'pickup' | 'delivered' | null
  /** How a delivered parcel arrived. */
  parcelDelivery?: 'hand' | 'mailbox' | 'parcel_box' | 'post_office' | 'other' | 'by_hand' | null
}

export type CustomerFormView = {
  needsAddress: boolean
  address: Address | null
  editable: boolean
  handoffs?: TrackWhen[]
  total?: number
  /** Stall discount already taken off `total`; item costs are list prices. */
  discount?: number
  paymentState?: PaymentState
  items?: OrderItem[]
  token: string
  orderCode: string
  withName: boolean
  alreadySubmitted: boolean
  customer: Customer
  item: OrderItem
}

export type ItemFormPayload = {
  orderItemId: string
  petName: string
  backName?: string
  note?: string
  photos: Photo[]
}

export type CustomerFormPayload = {
  address?: Address
  customerName: string
  phone: string
  email: string
  items: ItemFormPayload[]
  /** Language for customer e-mails. */
  locale?: 'de' | 'en'
}

/**
 * Staff fill in what a remote customer already sent (Send link). Every field is optional: what is missing stays as it
 * is, an item row that is absent stays untouched, and the order's form is not marked as submitted.
 */
export type StaffCustomerDetailsPayload = {
  address?: Address
  customerName?: string
  phone?: string
  email?: string
  /** true ticks "No e-mail" (clears the stored one), false unticks, absent keeps it; a typed e-mail wins. */
  noEmail?: boolean
  noPhone?: boolean
  items: ItemFormPayload[]
}

export type CreateSaleItemInput = {
  kind: ItemKind
  /** Required for finished ornaments and omitted for custom ornaments. */
  marketOrnamentId?: string
  withName: boolean
  color?: OrnamentColor
  finish?: CustomFinish
  size?: OrnamentSize | null
  paintDate?: string
  paintStart?: number
  paintEnd?: number
  deliveryKind: DeliveryKind
  marketId?: string
  marketDayId?: string
  pickupHour?: number | null
  address?: Address | null
  /** Optional staff-only note, at most 1000 characters. */
  staffNote?: string
}

export type CreateSaleInput = {
  plannedMove?: MoveSuggestion
  /** Market day of the sale, independent of each item’s pickup. Required when stalls overlap today. */
  soldOnMarketDayId?: string
  /** Optional: staff does not collect these; the customer form does. */
  customerName?: string
  phone?: string
  email?: string
  items: CreateSaleItemInput[]
  movedAnotherSell?: boolean
  /** Discounted total actually charged; must not exceed the list price. Omit to charge the list price. */
  chargedTotal?: number
}

export type CapacityResult = {
  ok: boolean
  slot: { date: string; startHour: number; endHour: number } | null
  remainingHours: number
  message: string
}

export type MoveSuggestion = {
  blockId: string
  orderCode: string
  title: string
  from: { date: string; startHour: number; endHour: number }
  to: { date: string; startHour: number; endHour: number }
  freedSlot: { date: string; startHour: number; endHour: number }
}

export type InventoryItem = { id: string; kind: ItemKind; color: OrnamentColor | null; finish?: CustomFinish | null; size?: OrnamentSize | null; quantity: number }
/** Staff-editable prices in euros. `revision` 0 means the server defaults; it increments on every save. */
export type Prices = {
  /** Big (10 cm) personalised ornament. */
  customPrice: number
  /** Medium (8 cm) personalised ornament. */
  customMediumPrice: number
  finishedPrice: number
  nameExtra: number
  shippingFee: number
  postCollectionDays: PostCollectionWeekday[]
  /** Read-only server policy: finished pieces may ship by Post only with a custom Post piece in the same order. */
  finishedWithCustom: boolean
  /** Letters allowed in the name painted on the back (1–20). Optional with older servers (then 5). */
  backNameMax?: number
  /**
   * The day pre-orders are painted from (ISO date). They take over in the web shop once the season has no room
   * left or is over, or at once with `preorderNow`. Null or absent: no pre-orders. Saved with `prices.setPreorder`.
   */
  preorderPaintFrom?: string | null
  preorderNow?: boolean
  revision: number
}
export type PricesUpdate = Omit<Prices, 'revision' | 'finishedWithCustom' | 'preorderPaintFrom' | 'preorderNow'> & { expectedRevision: number }
/** A resolved Post collection date; `override` is null when only the weekday and holiday rules apply. */
export type PostCollectionDay = { date: string; open: boolean; override: boolean | null }
/** Decimal hours, like `HourSpanDto`. */
export type HourSpan = { date: string; startHour: number; endHour: number }
export type MakeRoomMove = { itemId: string; orderCode: string; from: HourSpan; to: HourSpan }
/** `slot` is present only for `POST /api/agenda/make-room`. */
export type MakeRoomResult = { slot?: HourSpan; moved: MakeRoomMove[] }
export type MakeRoomInput = { date: string; minutes: number; marketDayId?: string }
export type PaintingDay = { date: string; open: boolean; maxPaintings: number; booked: number; openHour: number; closeHour: number; paintingMarketId?: string | null; paintingMarketName?: string | null }

export type ShopConfig = {
  /** Europe/Vienna wall-clock times (HH:mm). Optional with older servers. */
  deliveryWindowStart?: string
  deliveryWindowEnd?: string
  /** True when the server sends the order confirmation e-mail; the thanks page only promises it then. */
  confirmationEmail?: boolean
  seasonEnd: string
  deliveriesFrom: string | null
  seasonOver: boolean
  enabled: boolean
  /** Big (10 cm) personalised ornament. */
  customPrice: number
  /** Medium (8 cm) personalised ornament. */
  customMediumPrice: number
  finishedPrice: number
  nameExtra: number
  /** Letters allowed in the name painted on the back (staff setting). Optional with older servers (then 5). */
  backNameMax?: number
  deliveryFee: number
  maxItems: number
  colors: ShopColorOption[]
  /**
   * Pre-orders have taken over (staff set a day and the season has no room left, is over, or staff started them):
   * the day painting starts again. Null or absent (older servers) while the season is on sale.
   */
  preorderFrom?: string | null
  /** The first day a pre-order leaves by Post; the shop shows its month only. */
  preorderShipsFrom?: string | null
}

export type ShopColorOption = { color: OrnamentColor; finish: CustomFinish; size: OrnamentSize; inStock: boolean }

export type ShippingQuote = {
  available: boolean
  collectionDate: string | null
  arrivalFrom: string | null
  arrivalTo: string | null
  /** A pre-order sent after the season: the shop shows the month of `collectionDate`, not the dates. */
  preorder?: boolean
}

/** A stall day the customer can pick a web order up at (painting happens before it). */
export type ShopPickupDay = { date: string; marketDayId?: string; weekday: string; marketName: string; stall?: number | null; openTime: string; closeTime: string }

export type ShopItemInput = {
  kind: 'custom'
  withName: boolean
  color?: OrnamentColor
  finish?: CustomFinish
  size?: OrnamentSize | null
  petName?: string
  backName?: string
  note?: string
  photos: Photo[]
}

export type ShopCheckoutInput = {
  customerName: string
  email: string
  phone: string
  /** Required for Post shipping; omitted for market pickup. */
  address?: Address
  /** Market pickup date; omitted/nullable for Post shipping. */
  deliveryDate?: string | null
  /** Latest estimated arrival date confirmed by the customer, required for Post shipping. */
  expectedArrivalTo?: string | null
  /** The customer was offered a pre-order (no date shown) and agreed to it. */
  preorder?: boolean
  /** The shipping month the pre-order was shown with ("2027-03"); a later month is asked again. */
  expectedShipMonth?: string
  deliveryKind?: DeliveryKind
  marketDayId?: string
  /** Arrival time at the stall ('HH:mm'), market pickup only. */
  pickupTime?: string
  acceptTerms: boolean
  items: ShopItemInput[]
  /** Language for customer e-mails. */
  locale?: 'de' | 'en'
  /** Where the visitor came from (UTM tags, referring host, first page); omitted for direct visits. */
  attribution?: Attribution
}

export type ShopCheckoutResult = { orderCode: string; formToken: string; checkoutUrl: string }

/** Staff Statistics (GET /api/stats). Vienna dates, both inclusive; money in EUR. */
export type StatsFunnelStage = 'opened' | 'delivery' | 'review' | 'pay_click' | 'paid'
export type Stats = {
  from: string
  to: string
  /** Excludes cancelled orders and unpaid web checkouts (counted in `cancelled` / `checkoutsInProgress`). */
  sales: {
    orders: number; ornaments: number; custom: number; finished: number; withName: number
    revenue: number; received: number; outstanding: number; averageOrder: number
    cancelled: number; checkoutsInProgress: number
  }
  bySource: { source: 'stall' | 'web'; orders: number; ornaments: number; revenue: number }[]
  daily: { date: string; orders: number; ornaments: number; revenue: number; visits: number }[]
  colors: { color: string; finish: string; count: number }[]
  marketSales: { color: string; finish: MarketFinishKey; count: number }[]
  /** Paid web orders by where they came from ("direct" without a source). Absent with older servers. */
  webSources?: { source: string; campaign: string | null; orders: number; revenue: number }[]
  delivery: { market: number; vienna: number; post: number }
  /** Anonymous page loads; no cookies. */
  web: {
    homeViews: number; buyViews: number; trackViews: number; formViews: number
    funnel: { stage: StatsFunnelStage; count: number }[]
    validationErrors: { step: string; field: string; code: string; count: number }[]
    nameOn: number; nameOff: number
  }
}
