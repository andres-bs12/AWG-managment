import { buyMetricForHttp } from '../../lib/buyMetrics'
import { photoFromFile } from '../../lib/photoPrepare'
import type { Api } from '../contracts'
import { forgetFormToken, readFormToken, rememberFormToken } from '../formTokens'
import type {
  Attribution,
  AgendaDay,
  LeftToPaint,
  CustomerFormView,
  Order,
  OrderItem,
  PayView,
  Photo,
  Shipments,
  ShopConfig,
  ShippingQuote,
  ShopPickupDay,
  TrackView,
} from '../../domain/types'

const TOKEN_KEY = 'awg-staff-token'
const NETWORK_ERROR = 'Could not reach the server. Check your connection.'

const baseUrl: string = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')

export class HttpError extends Error {
  status: number
  code?: string
  field?: string
  /** Sub-code, e.g. NO_MOVABLE_SESSION → SAME_DAY_ONLY | NO_TARGET_SLOT | NOT_PAINTING_DAY. */
  reason?: string
  constructor(message: string, status: number, code?: string, field?: string, reason?: string) {
    super(message)
    this.status = status
    this.code = code
    this.field = field
    this.reason = reason
  }
}

type RequestOptions = { auth?: boolean; token?: string; handle401?: boolean; notify?: boolean }

function storedToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function jsonInit(method: string, body?: unknown): RequestInit {
  return body === undefined
    ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

/**
 * The order code alone is public, so Track only returns or changes the Vienna address with the
 * long form token. The customer's browser keeps it after submitting the form.
 */
function formTokenHeader(code: string): Record<string, string> {
  const token = readFormToken(code)
  return token ? { 'X-Form-Token': token } : {}
}

/** Parcel thumbnails come as /api/photos/... like every other staff photo: prefix the API origin. */
function withPhoto<T extends { photoUrl: string | null }>(row: T): T {
  return { ...row, photoUrl: absUrl(row.photoUrl ?? undefined) ?? null }
}

/** A server before the To ship list (rolling deploy) answers without it: an empty list, never a crash. */
function withToShip(shipments: Shipments): Shipments {
  return {
    ...shipments,
    toShipRows: (shipments.toShipRows ?? []).map(withPhoto),
    sent: (shipments.sent ?? []).map(withPhoto),
    delivered: (shipments.delivered ?? []).map(withPhoto),
  }
}

async function request<T>(path: string, init: RequestInit = {}, opts: RequestOptions = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  const token = opts.token ?? (opts.auth ? storedToken() : null)
  if (token) headers.set('Authorization', `Bearer ${token}`)

  let response: Response
  try {
    response = await fetch(`${baseUrl}${path}`, { ...init, headers })
  } catch {
    throw new Error(NETWORK_ERROR)
  }

  if (!response.ok) {
    if (response.status === 401 && opts.auth && opts.handle401 !== false) {
      try {
        localStorage.removeItem(TOKEN_KEY)
      } catch {
        /* ignore */
      }
      window.dispatchEvent(new Event('awg-session-expired'))
    }
    let message = ''
    let code: string | undefined
    let field: string | undefined
    let reason: string | undefined
    try {
      const body = (await response.json()) as { message?: string; code?: string; field?: string; reason?: string }
      message = body?.message ?? ''
      code = body.code
      field = body.field
      reason = body.reason
    } catch {
      /* body was not JSON */
    }
    // The proxy refuses an oversized body with a page, not JSON: name it so the form can say what to do.
    if (!code && response.status === 413) code = 'TOO_LARGE'
    throw new HttpError(message || `Request failed (${response.status}).`, response.status, code, field, reason)
  }

  if (opts.auth && opts.notify !== false && init.method && !['GET', 'HEAD'].includes(init.method)) {
    window.dispatchEvent(new Event('awg-staff-data-changed'))
  }
  if (response.status === 204) return undefined as T
  const text = await response.text()
  return (text ? JSON.parse(text) : undefined) as T
}

const staff = { auth: true } as const

// Photo URLs come back relative (/api/photos/{id}); prefix the base URL when set.
function absUrl(url: string | undefined): string | undefined {
  return url && baseUrl && url.startsWith('/') ? `${baseUrl}${url}` : url
}

function fixPhotos(photos: Photo[] | undefined): void {
  for (const photo of photos ?? []) photo.dataUrl = absUrl(photo.dataUrl) ?? photo.dataUrl
}

function fixItems(items: OrderItem[] | undefined): void {
  for (const item of items ?? []) {
    item.marketOrnamentId ??= null
    fixPhotos(item.photos)
  }
}

function fixDay(day: AgendaDay): AgendaDay {
  for (const slot of day.slots ?? []) {
    slot.photoUrl = slot.held ? null : absUrl(slot.photoUrl ?? slot.item?.photos?.[0]?.dataUrl) ?? null
    fixPhotos(slot.item?.photos)
  }
  for (const delivery of day.deliveries ?? []) delivery.photoUrl = absUrl(delivery.photoUrl)
  return day
}

function fixForm(view: CustomerFormView): CustomerFormView {
  fixPhotos(view.item?.photos)
  fixItems(view.items)
  return view
}

function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',')
  const meta = dataUrl.slice(5, comma)
  const isBase64 = meta.endsWith(';base64')
  const mime = (isBase64 ? meta.slice(0, -7) : meta) || 'application/octet-stream'
  const data = dataUrl.slice(comma + 1)
  if (!isBase64) return new Blob([decodeURIComponent(data)], { type: mime })
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

/** Multipart body shared by the customer form and the shop checkout: JSON payload plus new photos as files. */
function buildFormData<T extends { items: { photos: Photo[] }[] }>(payload: T): FormData {
  const form = new FormData()
  const reduced = {
    ...payload,
    items: payload.items.map((item) => ({
      ...item,
      photos: item.photos.map((photo) => ({ id: photo.id, name: photo.name })),
    })),
  }
  form.append('payload', new Blob([JSON.stringify(reduced)], { type: 'application/json' }))
  for (const item of payload.items) {
    for (const photo of item.photos) {
      if (photo.dataUrl.startsWith('data:')) {
        form.append(`photo-${photo.id}`, dataUrlToBlob(photo.dataUrl), photo.name)
      }
    }
  }
  return form
}

const enc = encodeURIComponent

export const httpApi: Api = {
  marketStock: {
    list: () => request('/api/market-stock', {}, staff),
    photo: async id => (await request<{ url: string | null }>(`/api/market-stock/${enc(id)}/photo`, {}, staff)).url,
    changeStatus: (id, status, revision) => request(`/api/market-stock/${enc(id)}`, jsonInit('PATCH', { status, revision }), staff),
    savePhoto: (id, photo, revision) => {
      const body = new FormData()
      body.set('photo', photo, 'ornament.jpg')
      body.set('revision', String(revision))
      return request(`/api/market-stock/${enc(id)}/photo`, { method: 'PUT', body }, staff)
    },
  },
  inventory: { list: () => request('/api/inventory', {}, staff), update: (id, quantity, expectedQuantity) => request(`/api/inventory/${enc(id)}`, jsonInit('PATCH', { quantity, expectedQuantity }), staff) },
  prices: { get: () => request('/api/prices', {}, staff), update: (input) => request('/api/prices', jsonInit('PUT', input), staff), setPreorder: (paintFrom, now) => request('/api/prices/preorder', jsonInit('PUT', { paintFrom, now }), staff) },
  paintingDays: { list: (from, to) => request(`/api/painting-days?from=${enc(from)}&to=${enc(to)}`, {}, staff), update: (date, open, settings) => request(`/api/painting-days/${enc(date)}`, jsonInit('PATCH', { open, ...settings }), staff) },
  shipping: {
    window: (readyOn) => request<ShippingQuote>('/api/shipping/window', jsonInit('POST', { readyOn }), { ...staff, notify: false }),
    collectionDays: (from, to) => request(`/api/shipping/collection-days?from=${enc(from)}&to=${enc(to)}`, {}, staff),
    setCollectionDay: (date, open) => request(`/api/shipping/collection-days/${enc(date)}`, jsonInit('PUT', { open }), staff),
  },
  auth: {
    login: (email, password) =>
      request('/api/staff/login', jsonInit('POST', { email, password })),
    me: (token) => request('/api/staff/me', {}, { token }),
    logout: () => request('/api/staff/logout', { method: 'POST' }, staff),
    changePassword: (currentPassword, newPassword) => request('/api/staff/password', jsonInit('POST', { currentPassword, newPassword }), { auth: true, handle401: false }),
  },
  markets: {
    listMarkets: () => request('/api/markets', {}, staff),
    listMarketDays: (marketId) =>
      request(`/api/market-days${marketId ? `?marketId=${enc(marketId)}` : ''}`, {}, staff),
    saveMarket: (input) => request('/api/markets', jsonInit('POST', input), staff),
    deleteMarket: (id) => request(`/api/markets/${enc(id)}`, { method: 'DELETE' }, staff),
    deleteMarketDay: (id) => request(`/api/market-days/${enc(id)}`, { method: 'DELETE' }, staff),
  },
  shipments: {
    list: async () => withToShip(await request<Shipments>('/api/shipments', {}, staff)),
    check: async () => withToShip(await request<Shipments>('/api/shipments/check', { method: 'POST' }, { ...staff, notify: false })),
    setNote: (orderId, note) => request(`/api/shipments/${enc(orderId)}/note`, jsonInit('PUT', { note }), staff),
    setTrackingNumber: (orderId, trackingNumber) => request(`/api/shipments/${enc(orderId)}/tracking-number`, jsonInit('PUT', { trackingNumber }), staff),
    setByHand: (orderId) => request(`/api/shipments/${enc(orderId)}/by-hand`, { method: 'POST' }, staff),
  },
  agenda: {
    listDays: async () => (await request<AgendaDay[]>('/api/agenda/days', {}, staff)).map(fixDay),
    getDay: async (date) => fixDay(await request<AgendaDay>(`/api/agenda/days/${enc(date)}`, {}, staff)),
    leftToPaint: async () => {
      const list = await request<LeftToPaint>('/api/agenda/left-to-paint', {}, staff)
      return { ...list, rows: list.rows.map(row => ({ ...row, photoUrl: absUrl(row.photoUrl ?? undefined) ?? null })) }
    },
    moveBlock: (blockId, date, startHour, endHour) =>
      request(`/api/agenda/blocks/${enc(blockId)}`, jsonInit('PATCH', endHour == null ? { date, startHour } : { date, startHour, endHour }), staff),
    checkCapacity: (input) => request('/api/agenda/capacity', jsonInit('POST', input), { ...staff, notify: false }),
    findMoveSuggestion: async (input) =>
      (await request('/api/agenda/move-suggestion', jsonInit('POST', input), { ...staff, notify: false })) ?? null,
    makeRoomForBlock: (itemId, preview) => request(`/api/agenda/blocks/${enc(itemId)}/make-room${preview ? '?preview=true' : ''}`, { method: 'POST' }, staff),
    makeRoom: (input, key) => request('/api/agenda/make-room', { ...jsonInit('POST', input), headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key } }, staff),
  },
  orders: {
    listSales: async (filters) => {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(filters)) if (value !== undefined && value !== '') params.set(key, String(value))
      const result = await request<Awaited<ReturnType<Api['orders']['listSales']>>>(`/api/orders?${params}`, {}, staff)
      for (const order of result.orders) {
        for (const item of order.saleItems ?? []) item.photoUrl = absUrl(item.photoUrl ?? undefined) ?? null
      }
      return result
    },
    search: (query) => request(`/api/orders/search?q=${enc(query)}`, {}, staff),
    attention: () => request('/api/orders/attention', {}, staff),
    markReviewed: (id) => request(`/api/orders/${enc(id)}/reviewed`, { method: 'POST' }, staff),
    saveCustomerDetails: async (orderId, payload) => fixForm(await request<CustomerFormView>(
      `/api/orders/${enc(orderId)}/customer-details`, { method: 'PUT', body: buildFormData(payload) }, staff)),
    getOrder: (id) => request(`/api/orders/${enc(id)}`, {}, staff),
    getOrderByCode: async (code) => {
      try {
        return await request<Order>(`/api/orders?code=${enc(code)}`, {}, staff)
      } catch (err) {
        if (err instanceof HttpError && err.status === 404) return null
        throw err
      }
    },
    getOrderBundle: async (id) => {
      const bundle = await request<Awaited<ReturnType<Api['orders']['getOrderBundle']>>>(
        `/api/orders/${enc(id)}/bundle`,
        {},
        staff,
      )
      fixItems(bundle.items)
      if (bundle.parcel) {
        bundle.parcel = {
          ...bundle.parcel,
          toShip: bundle.parcel.toShip ? withPhoto(bundle.parcel.toShip) : null,
          shipped: bundle.parcel.shipped ? withPhoto(bundle.parcel.shipped) : null,
        }
      }
      return bundle
    },
    createSale: (input, key) => request('/api/orders', { ...jsonInit('POST', input), headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key } }, staff),
    cancelOrder: (id, reason) => request(`/api/orders/${enc(id)}/cancel`, jsonInit('POST', { reason }), staff),
    changeItemHandoff: (orderId, itemId, input) => request(`/api/orders/${enc(orderId)}/items/${enc(itemId)}/handoff`, jsonInit('PATCH', input), staff),
    setItemStaffNote: (orderId, itemId, note) => request(`/api/orders/${enc(orderId)}/items/${enc(itemId)}/staff-note`, jsonInit('PATCH', { note }), staff),
    setItemStatus: (orderId, itemId, status) =>
      request(
        `/api/orders/${enc(orderId)}/items/${enc(itemId)}/status`,
        jsonInit('PATCH', { status }),
        staff,
      ),
    setSaleMarket: (orderId, marketDayId) => request(`/api/orders/${enc(orderId)}/market`, jsonInit('PATCH', { marketDayId }), staff),
    setHandedOver: (orderId, handedOver, itemIds, trackingNumber, collectMethod, byHand) =>
      request(
        `/api/orders/${enc(orderId)}/handed-over`,
        jsonInit('PATCH', { handedOver, itemIds, ...(trackingNumber !== undefined ? { trackingNumber } : {}), ...(collectMethod ? { collectMethod } : {}), ...(byHand ? { byHand: true } : {}) }),
        staff,
      ),
  },
  payments: {
    requestOnlinePayment: (orderId, mode, deposit) =>
      request(`/api/orders/${enc(orderId)}/online-payment`, jsonInit('PUT', { mode, ...(deposit != null ? { deposit } : {}) }), staff),
    stopOnlinePayment: (orderId) => request(`/api/orders/${enc(orderId)}/online-payment`, { method: 'DELETE' }, staff),
    setPrice: (orderId, chargedTotal) => request(`/api/orders/${enc(orderId)}/price`, jsonInit('PATCH', { chargedTotal }), staff),
    setPaymentState: (orderId, state, method, amountPaid) =>
      request(
        `/api/orders/${enc(orderId)}/payment-state`,
        jsonInit('PATCH', { state, method: method ?? null, amountPaid }),
        staff,
      ),
  },
  pay: {
    view: (token) => request<PayView>(`/api/pay/${enc(token)}`),
    start: (token, locale) => request<{ checkoutUrl: string }>(`/api/pay/${enc(token)}`, jsonInit('POST', { locale })),
  },
  tracking: {
    getByCode: (code) =>
      request<TrackView>(`/api/track/${enc(code)}`, { headers: formTokenHeader(code) }),
  },
  forms: {
    getForm: async (token) => fixForm(await request<CustomerFormView>(`/api/forms/${enc(token)}`)),
    submitForm: async (token, payload, options) => {
      const result = await request<{ orderCode: string }>(`/api/forms/${enc(token)}`, {
        method: 'POST',
        body: buildFormData(payload),
      })
      rememberFormToken(result.orderCode, token, options?.rememberToken)
      return result
    },
  },
  uploads: {
    toPhoto: photoFromFile,
  },
  metrics: { track: (metric) => request('/api/metrics/buy', jsonInit('POST', buyMetricForHttp(metric))) },
  stats: { get: (from, to) => request(`/api/stats?from=${enc(from)}&to=${enc(to)}`, {}, staff) },
  shop: {
    abandonCheckout: async (code) => {
      const previous = await request<Attribution | undefined>(`/api/shop/checkout/${enc(code)}/abandon`, { method: 'POST', headers: formTokenHeader(code) })
      forgetFormToken(code)
      return previous ?? null
    },
    confirmWaitlist: (token) => request('/api/shop/waitlist/confirm', jsonInit('POST', { token })),
    unsubscribeWaitlist: (token) => request('/api/shop/waitlist/unsubscribe', jsonInit('POST', { token })),
    joinWaitlist: (email, locale) => request('/api/shop/waitlist', jsonInit('POST', { email, locale })),
    getConfig: () => request<ShopConfig>('/api/shop/config'),
    shippingQuote: (items) => request<ShippingQuote>('/api/shop/shipping-quote', jsonInit('POST', { items })),
    listPickupDays: (items) => request<ShopPickupDay[]>('/api/shop/pickup-days', jsonInit('POST', { items })),
    checkout: async (input) => {
      const result = await request<{ orderCode: string; formToken: string; checkoutUrl: string }>(
        '/api/shop/checkout',
        { method: 'POST', body: buildFormData(input) },
      )
      rememberFormToken(result.orderCode, result.formToken)
      return result
    },
  },
}
