# Sustituir mocks por Spring

El swap está implementado y en producción con v3.1.0. La UI llama solo a `api` (`frontend/src/api/client.ts`); `VITE_DATA_SOURCE=mock` queda como valor predeterminado de desarrollo/demo y producción exige `http`. El cliente HTTP completo vive en `frontend/src/api/http/services.ts`.

## 1. Encender HTTP

En `frontend/.env`:

```
VITE_DATA_SOURCE=http
VITE_API_BASE_URL=http://localhost:8080
```

No hace falta tocar páginas. Vite usa el proxy `/api` local si no se especifica una base externa.

## 2. Contrato

Tipos en `frontend/src/domain/types.ts` (nombres alineados a FigJam Entities: `Customer`, `Order`, `OrderItem`, `Market`, `MarketDay`, `TimeBlock`, `StaffUser`).

Interfaces en `frontend/src/api/contracts.ts`; sus implementaciones mock y HTTP comparten ese contrato.

Auth: el staff ya guarda un token en `localStorage` (`awg-staff-token`) y `AuthContext` lo revalida con `api.auth.me`. En HTTP, manda `Authorization: Bearer <token>` en el helper de `fetch`.

## 3. Mapa implementado

Todos los cuerpos y respuestas tienen la forma de `frontend/src/domain/types.ts`. Errores: `{ status, message, code, field }` (código/campo según el error); `lib/apiError.ts` los traduce para la UI.

| Servicio UI | Endpoint | Auth |
|-------------|----------|------|
| `auth.login` / `me` / `logout` | `POST /api/staff/login`, `GET /api/staff/me`, `POST /api/staff/logout` | login público |
| `markets.*` | `GET /api/markets`, `GET /api/market-days[?marketId=]`, `POST /api/markets`, `DELETE /api/markets/{id}`, `DELETE /api/market-days/{id}` | staff |
| `agenda.*` | `GET /api/agenda/days`, `GET /api/agenda/days/{date}`, `PATCH /api/agenda/blocks/{itemId}`, `POST /api/agenda/capacity`, `POST /api/agenda/move-suggestion` (204 = ninguna) | staff |
| `agenda.leftToPaint` | `GET /api/agenda/left-to-paint` | staff |
| `agenda.makeRoomForBlock` / `makeRoom` | `POST /api/agenda/blocks/{itemId}/make-room`, `POST /api/agenda/make-room` | staff |
| `paintingDays.*` | `GET /api/painting-days?from=&to=`, `PATCH /api/painting-days/{date}` | staff |
| `marketStock.*` | `GET /api/market-stock`, `PATCH /api/market-stock/{id}`, `GET/PUT /api/market-stock/{id}/photo` | staff |
| `stats.get` | `GET /api/stats?from=&to=` | staff |
| `prices.*` | `GET/PUT /api/prices`, `PUT /api/prices/preorder` | staff |
| `shipping.*` | `POST /api/shipping/window`, `GET /api/shipping/collection-days?from=&to=`, `PUT /api/shipping/collection-days/{date}` | staff |
| `orders.*` | `GET /api/orders/{id}`, `GET /api/orders` (filtros o `code=`), `GET /api/orders/{id}/bundle`, `POST /api/orders`, `PATCH /api/orders/{id}/items/{itemId}/status`, `PATCH/PUT /api/orders/{id}/handed-over`, `POST /api/orders/{id}/cancel` | staff |
| `payments.setPaymentState` | `PATCH /api/orders/{id}/payment-state` `{ state, method?, amountPaid? }` | staff |
| `payments.setPrice` | `PATCH /api/orders/{id}/price` `{ chargedTotal }` | staff |
| `orders.setSaleMarket` | `PATCH /api/orders/{id}/market` `{ marketDayId }` | staff |
| `tracking.getByCode` | `GET /api/track/{code}` | público; `X-Form-Token` cuando está disponible |
| `forms.getForm` / `submitForm` | `GET /api/forms/{token}`, `POST /api/forms/{token}` (multipart `payload` + `photo-{id}`) | público por token |
| fotos | `GET /api/photos/{id}` | público (id no adivinable) |
| `shop.*` | `GET /api/shop/config`, `POST /api/shop/pickup-days`, `POST /api/shop/shipping-quote`, `POST /api/shop/checkout`, webhook `POST /api/shop/stripe/webhook` | público |

Notas: no hay entidad `TimeBlock`; el bloque se deriva de `OrderItem.paintStart/paintEnd` y su `id` es el del ítem. La recogida en mercado conserva su `marketDayId` en el ítem. El bloque usa el puesto efectivo de pintura del día. `recordPayment` se eliminó del contrato: el staff marca estados.

## 4. Contratos de v3.1

- **Stock numerado.** New sale envía `marketOrnamentId` en el ítem de `POST /api/orders`. Una pieza vendida o sin pintar produce 409 `MARKET_STOCK_SOLD` o `MARKET_STOCK_NOT_READY`. El PATCH de stock usa `{ status, revision }`; el PUT de foto es multipart con `photo` (JPEG, máx. 5 MB) y `revision`. Vender desde Stock devuelve `MARKET_STOCK_SELL_IN_SALE`; una revisión obsoleta, 409 `MARKET_STOCK_CHANGED`. Cancelar la venta devuelve el adorno a `painted`.
- **Dos puestos.** `POST /api/orders` usa `soldOnMarketDayId` para la venta y `marketDayId` por ítem para la recogida. Cuando se solapan puestos se exige el día del puesto de venta. `GET /api/agenda/days` expone `markets` y `marketDays`. El PATCH de Painting days acepta `paintingMarketId` (omitir conserva, `null` quita la selección). El puesto efectivo es el elegido, el primario abierto o el que abra antes. Reservar una recogida el mismo día de pintura en otro puesto devuelve 409 `PAINT_NOT_AT_THIS_MARKET`; cambiar el puesto de pintura nunca se rechaza por recogidas ya acordadas. Capacidad y sugerencias reciben `handoffMarketDayId` y descartan esos huecos.
- **Recogida web.** `pickup-days` devuelve `marketDayId`, que el checkout manda con `deliveryDate` y `pickupTime`. En un solapamiento solo se ofrece el primario si abre ese día. Fecha o puesto inválidos → `PICKUP_DAY_INVALID`. Hora inválida → `PICKUP_TIME_INVALID`.
- **Plan de pintura web (dueño, 2026-12-11).** `ShopService.plan` da a cada Kugel el primer hueco libre: desde mañana (o `awg.post.paint-from` en Post), dentro del horario de pintura y hasta `maxPaintings` por día, siempre en un día anterior a la entrega. La entrega se calcula desde ahí: `pickup-days` ofrece los días de puesto posteriores a la última sesión y `shipping-quote` la primera recogida de Correos posterior. La colocación fuera de horario es solo del staff. Un checkout `PENDING` o `REVIEW` conserva sus horas. El mock lo refleja en `lib/postShipping.ts` (`planPostShipping`).
- **Post web.** `shipping-quote` recibe `{ items }` y devuelve `{ available, collectionDate, arrivalFrom, arrivalTo }` con fechas ISO o `null`. Sustituye a `delivery-dates`. En checkout, `deliveryKind: "post"` requiere dirección austríaca y `expectedArrivalTo`. El servidor recotiza bajo `ScheduleLock`: 409 `SHIPPING_UNAVAILABLE` o `SHIPPING_WINDOW_CHANGED` si no puede cumplir el rango. CP inválido → `POSTAL_INVALID`.
- **Post staff.** `shipping/window` recibe `{ readyOn }` y devuelve la forma de la cotización. `collection-days` devuelve `{ date, open, override }` para cada día de recogida o excepción del rango; el PUT recibe `{ open }` (`null` elimina la excepción). Prices añade `shippingFee` y `postCollectionDays`. La venta calcula en servidor la recogida y el rango. Con `awg.post.finished-with-custom` activo, enviar una pieza terminada exige una personalizada por Post en el mismo pedido (`SHIPPING_NEEDS_CUSTOM`).
- **Entrega y Track.** Post guarda la recogida en `handoffDate` y expone el rango `arrivalFrom`/`arrivalTo`. Handover acepta `{ handedOver, itemIds?, trackingNumber? }`. El pedido expone `trackingNumber` y `trackingUrl`; Track muestra el enlace de post.at cuando corresponde. `vienna` sigue disponible para leer entregas antiguas.
- **Make room.** El endpoint por ítem devuelve `{ moved }` y rechaza sesiones no elegibles (`SESSION_NOT_MOVABLE`) o sin hueco compatible (`NO_SLOT_KEEPS_PROMISE`). El endpoint del día recibe `{ date, minutes, marketDayId? }` y un `Idempotency-Key`, y devuelve `{ slot, moved }` o 409 `NO_MOVABLE_SESSION` con `reason`. Ambos mantienen las fechas de recogida/entrega y el rango de llegada. Ver [contrato de Post y Make room](../tasks/post-shipping-contract-2026-11-20.md) para las formas de los movimientos.

## 5. Fotos y Stripe

- Mock: `FileReader` → `dataUrl` en memoria.
- Real: `toPhoto` sigue leyendo el archivo en el navegador (vista previa); `submitForm`/`shop.checkout` suben los archivos en multipart. El backend detecta el tipo por bytes (JPEG/PNG/WebP/HEIC, máx. 32 MB por foto y 60 fotos nuevas por petición, dentro de los 64 MB de la petición; el contenedor admite hasta 130 partes y 4 KB de cabecera por parte para que esos límites los responda siempre la aplicación), los guarda en `UPLOADS_DIR` y devuelve `/api/photos/{id}`.
- Pagos en el puesto: el staff verifica el cobro y marca el estado; la app no cobra. Pagos online: solo la tienda web, con Stripe Checkout (ver `docs/README.md`).

En HTTP el login oculta credenciales demo y «Reset demo data».

## Staff order and agenda details

- `orders.search(q)` → `GET /api/orders/search?q=…`; `orders.attention()` → `GET /api/orders/attention`. Both return `OrderSummary[]`: id, code, customerName, phone, createdAt, paymentState, checkoutStatus (lowercase/null), total, items (count), nextHandoffDate, handedOver and `needsReview`.
- Attention lists, newest first, paid web orders not yet reviewed (`needsReview: true`), then web checkouts still `pending` or in `review`. `orders.markReviewed(id)` → `POST /api/orders/{id}/reviewed` (staff) sets `reviewedAt` once and returns the `Order`; repeating it keeps the first time. Stall sales are created already reviewed. `Order` carries `needsReview` and `reviewedAt`.
- `forms.submitForm` and `shop.checkout` accept an optional `locale` (`de`/`en`) for customer e-mails; German when missing.
- **Back-name limit (V20).** `Prices.backNameMax` (1–20, default 5) is edited on Stock; the PUT field is optional and `null` keeps the saved limit. `ShopConfig.backNameMax` exposes it to `/buy` and `/form/:token`. Shop checkout and the QR form reject a longer name with `400 VALIDATION` on `items[n].backName`; the QR form accepts a name already saved on the order unchanged, so orders taken under an older limit stay valid. Clients fall back to 5 when the field is missing.
- **Ornament size (V21, 2026-11-26).** Every custom ornament is `size: 'big'` (10 cm) or `'medium'` (8 cm). `CreateSaleItemInput.size` and `ShopItemInput.size` are required for custom items (`400 VALIDATION` on `items[n].size`) and ignored for finished pieces. `OrderItem`, `TrackItemView` and `AgendaDelivery` return `size` (null for finished pieces; custom items sold before V21 were migrated to `big`). `customPrice` is the big price and the new `customMediumPrice` the medium one, in `Prices`, `PricesUpdate` (required) and `ShopConfig`. Item cost = size price + name surcharge.
- **Sale market (2026-11-26, no migration).** `Order.soldOnMarketDayId` / `soldAtMarketName` say which stall a stall sale counts for (from `order_item.sold_on_day_id`; null for web orders or a sale made when no stall was open). `PATCH /api/orders/{id}/market` moves a stall sale to another market: the day must be a `market` (not `home`) day on the sale's own Vienna date, else `400 VALIDATION` on `marketDayId`; web orders give `409 WEB_ORDER_MARKET`. It sets the sold-on day of every item and moves the handoff day of finished pieces handed over at the sale; custom pickups and painting are untouched. Why: on 26 Nov 2026 the first sales were made before the real market was loaded, and the only fix was SQL by hand.
- **Base stock per size (V22, 2026-11-26).** `InventoryItem.size` is `'big' | 'medium'` for custom rows (null for the finished row) and each colour/finish has one row per size. `ShopConfig.colors[]` carries `size` too, so `inStock` is per size, colour and finish. A sale or checkout deducts the row of the chosen size; `409 OUT_OF_STOCK` names the size. V22 marks existing rows big and adds medium rows at 0.
- `ShopConfig.finishedPrice` joins customPrice/nameExtra. Staff must have all three finite server prices before creating a sale; there is no client price fallback. The shop still sells custom ornaments only.
- Order/bundle responses add lowercase `checkoutStatus` and `source` (`web`/`stall`). PENDING disables manual collection; PENDING/REVIEW disable painting actions.
- `AgendaSlot` adds `held` and nullable `holdUntil` (ISO instant). A held slot has `order/item/customer = null`; REVIEW holds have no expiry promise. Keep held blocks in overlap/capacity geometry.
- `AgendaDelivery` adds `remaining` and `paymentState`. The balance uses amountPaid, including deposits that differ from 50%. UI confirms before handing over a balance-due order and re-reads the bundle before handover.
- Staff HTTP mutations dispatch a data-change event after a successful response; readers also refetch on focus/visibility and every minute. HTTP 401 emits a session event; the router keeps `next` and the draft, without a full reload. Offline bootstrap retains the token.
- New stall dates with Vienna deliveries retain 400 `DAY_HAS_DELIVERIES`, field `days`; the mock follows the same rejection. Painted custom bases are not returned to stock on cancellation.

Payment and handover are separate server operations. If payment succeeds and handover fails, retry handover on the paid order.

## Staff sales list (2026-11-06)

- `orders.listSales(filters)` → staff-authenticated `GET /api/orders` without the `code` parameter. Optional filters: `state=due|unpaid|deposit|paid|pending|review|cancelled` (`due` = unpaid or deposit, 2026-12-11), `source=stall|web`, `market=<market id>` (2026-11-27: stall sales with at least one ornament sold on a day of that market, by `soldOnDay`), `from`/`to` calendar dates, `query` (code, customer name or at least three phone digits), zero-based `page` and `size` (default 20, maximum 50).
- The response is `{ orders: OrderSummary[], page, size, totalElements, totalPages, received }`, ordered by creation time and id descending. `from` and `to` include the whole selected calendar days in Europe/Vienna. Filters apply before pagination. A pending/review checkout has that displayed state and is excluded from `state=unpaid`.
- Summaries include `source` (`stall` for legacy null sources), `status` (`ACTIVE`/`CANCELLED`) and nullable `soldAtMarketName`, read from the selling market day. Sales results also include `saleItems` with the item ID, kind, colour, first reference photo URL and numbered ornament ID where present. Since 2026-12-11 a cancelled order is not a sale (owner): it is listed only under `state=cancelled`, never without a state or under a payment state, and that list ignores what it had paid. The MCP list of recent orders still shows cancelled orders next to the sales. Erased orders are omitted, as in staff search.
- `received` (2026-11-27; `total` and `count` since 2026-12-11) is `{ card, cash, other, due, total, count }` — `total` is what the counted sales were sold for and `count` how many they are; the rest is the money actually received (`amountPaid`) over **every page** of the current filters, split by `paymentMethod`. Cancelled orders and web checkouts still pending/review are left out; `other` holds old paid orders with no method recorded (the UI shows it only when it is above 0); `due` is total minus received on those same sales (deposits and unpaid), never negative. Computed in `OrderService.listSales` with the same Specification as the list, so the totals always match what the filters show.
- `/staff/sales` provides Today / 7 days / All, payment/source/market filters with Clear, a Total · n sales | Card | Cash | Due strip for the range and filters (hidden when nothing is counted), and a link to each order. A cancelled row reads `Cancelled` or `Cancelled · €x paid`, never an amount due. The staff header handles interactive search. Sales still accepts `q` in the URL, and filter and page parameters survive the return from order detail. These fields use existing records and require no migration.


### Painting market switch (2026-11-29)

`PATCH /api/painting-days/{date}` with `paintingMarketId` never depends on pickups already agreed (owner, 2026-11-29): it always switches and leaves every pickup at its market, because the ornament is carried there. Moving a session within its own day (`PATCH /api/agenda/blocks/{id}`, Make room, a planned move in a sale) is not checked against the painting market either; landing a session on the pickup day at another stall still answers 409 `PAINT_NOT_AT_THIS_MARKET`. Only on request, `movePickups: true` re-points the same-day pickups **still to paint** to the new stall's market day: the pickup hour is kept, an hour before the stall opens becomes its opening hour, and an hour after it closes is refused with a plain 409 ("A pickup at HH:MM is after <market> closes. Change it first.") without changing anything. The staff UI does not send it (the MCP tool `set_painting_market` can); the mock always leaves pickups in place.

### Handoff change and hand-placed sessions (2026-11-29)

`PATCH /api/orders/{id}/items/{itemId}/handoff` (staff) changes one ornament's handoff and answers 204. A market pickup takes `{ marketDayId, pickupHour }` (a stall market day from today on; the hour inside its opening hours and not passed; `pickupHour` is required for a custom ornament). A Post ornament takes `{ postDate }`: any working day from today on (Mon–Fri, not a public holiday; by hand it need not be a Post collection day, else `400 VALIDATION` on `postDate`), and every Post ornament of the order that is not handed over moves with it, with the arrival window recalculated. The fields sent decide the kind (2026-12-01): `postDate` on a pickup ornament turns it into Post (it joins the order's parcel; pickup day and hour are cleared) and `marketDayId` on a Post ornament turns it into a pickup (arrival cleared; the rest of the parcel stays Post). Both fields: `400 VALIDATION`. Price and Post fee stay as sold. A finished piece goes by Post only with a personalised Post ornament of the same order, and the last personalised ornament cannot leave a parcel of finished pieces: `409 SHIPPING_NEEDS_CUSTOM`. The paint session is never moved: when a session of an ornament still to paint would end after the new handoff the answer is 409 `PAINT_AFTER_HANDOFF`; a new same-day pickup at a stall where Gaby does not paint is 409 `PAINT_NOT_AT_THIS_MARKET` (changing only the hour of an agreed pickup is not). Handed over: 409 `ALREADY_HANDED_OVER`; unconfirmed web checkout: 409 `PAYMENT_PENDING`; legacy Vienna delivery: 409 `HANDOFF_FIXED`. No e-mail is sent. The mock mirrors this.

`PATCH /api/agenda/blocks/{id}` (a session placed by hand) may end exactly at the pickup hour and may put a Post ornament on its collection day. Since 2026-11-30 there is no handling time anywhere: `POST /api/orders`, capacity and suggestions also accept a session that ends exactly at the pickup hour. The automatic planners still paint Post ornaments at least a day before collection.

`GET /api/agenda/left-to-paint` (staff, 2026-12-05) answers `{ today, rows }`: every ornament still to paint on any day, ordered by paint session (those without one first). A row is listed when it is not painted (`productionStatus` not `finished`), not handed over, its order is not an unconfirmed web checkout, and it is a personalised ornament or has a paint session. Each row: `itemId`, `orderId`, `orderCode`, `customerName`, `petName`, `color`, `finish`, `size`, `backName`, `productionStatus`, `waitingForCustomer` (no photos yet, or a name still missing), `photoUrl`, `paintDate` / `startHour` / `endHour` (null without a session), `late` (the same rule as the red sessions of the Agenda), `deliveryKind`, `handoffDate`, `pickupHour`, `marketName`. The page groups the rows in the browser (`lib/leftToPaint.ts`). No contact data.

Since 2026-12-09 the same answer also carries each row's `paymentState` (`paid`, `deposit`, `unpaid`) and `postCutoff`: `{ lastPaintDate, collectionDate, lastArrival }`, the last painting day from today whose Post parcel still arrives by `lastArrival` (the day before the season ends), with that collection; both null when no day makes it any more. Both are optional for older servers. The Free slots screen (`/staff/free-slots`, `lib/freeSlots.ts`) joins these rows with `GET /api/painting-days?from=today&to=lastArrival` and the Agenda days: a day holds `maxPaintings` sessions (one per painting hour) and `booked` of them are taken (web holds included); today only counts what still fits before the painting hours end. Its − and + change that day's hours through `PATCH /api/painting-days/{date}` (one hour; the last slot closes the day), a session moves with `PATCH /api/agenda/blocks/{itemId}` after a `POST /api/agenda/capacity` preview, and a free slot opens New sale with `?kind=custom&date&start&end`.

Since 2026-12-11 each row also carries `handoffMarketDayId` (the market day of a pickup, `null` for Post and Vienna), so New sale can change a pickup hour with `POST /api/orders/{id}/items/{itemId}/handoff` when a moved ornament would be ready later.

**Slots by count (2026-12-11).** A painting day holds a number of ornaments (`maxPaintings`, one per painting hour), not hours. `POST /api/agenda/capacity` first looks for a gap inside the painting hours; when there is none and the day is open with a slot left by count, it answers a time after the painting hours (up to 23:45, never past `beforeHour`). Only on days after today: today the hours still bound the session. A staff sale (`POST /api/sales`) and a move (`PATCH /api/agenda/blocks/{itemId}`) accept such a session under the same condition. The web shop and Make room keep to the painting hours. Editing a market only refuses hours that push a session out of them; a session that already sat after the hours does not block the edit.

`POST /api/agenda/blocks/{id}/make-room?preview=true` answers the same `MakeRoomResult` the move would give (same 409 codes) without moving anything and without taking the schedule lock; the Agenda shows it and repeats the call without `preview` only after staff confirm. Without the parameter the endpoint moves at once, as before.

Staff note: `OrderItem.staffNote` (staff payloads only; absent from the customer form view, Track and the shop). `POST /api/orders` items accept an optional `staffNote` (max 1000). `PATCH /api/orders/{id}/items/{itemId}/staff-note` with `{ "note": "..." }` sets it (trimmed, max 1000 → 400 `VALIDATION` field `note`), a blank note clears it, 204. Refused on a cancelled order.

Same-day rule: `PAINT_NOT_AT_THIS_MARKET` now applies only when the paint date is today. A later day may be painted and picked up that same day at the stall where Gaby does not paint.

`PATCH /api/agenda/blocks/{id}` accepts an optional `endHour`: the session then runs from `startHour` to `endHour` (at least 15 minutes, 400 `VALIDATION` field `endHour` otherwise); without it the length is kept. A session in progress keeps its day and start (only the end may change, also when that start is in the past); a finished session answers 409.

Photos: the server accepts a JPEG whose decoder only warns about padding before a marker (phone cameras); any other decoder warning or error is still `PHOTO_INVALID`. The client (`lib/photoPrepare.ts`, shared by mock and HTTP) redraws every photo the browser can draw as a JPEG of at most 2400 px and 1 MB before anything else, whatever the original weighs or is called; photos are read one at a time. Only a file the browser cannot draw travels as it is, and only then its type (JPEG, PNG, WebP, HEIC) and size (32 MB) matter. Size errors carry a code the client translates: `PHOTO_TOO_LARGE` (400), `TOO_MANY_PHOTOS` (400, field `photos`, more than 60 new photos) and `TOO_LARGE` (413; the client also sets it when the proxy answers 413 without JSON). A refused photo (`PHOTO_TOO_LARGE`, `PHOTO_INVALID`) names its ornament: field `items[n].photos`, `n` being the position in the request's `items`; both forms open that ornament and focus its photos. The servlet container never answers for a photo: its own limits (`spring.servlet.multipart.max-file-size=64MB`, `server.tomcat.max-part-count=130`, `server.tomcat.max-part-header-size=4KB`) sit above the application's (32 MB per photo, 60 new photos, a file name of any usual length), because the container's refusal is a bare 413 that reads as "too large" whatever the real cause.

`GET`/`POST /api/forms/{token}` of a cancelled order answer 404 `FORM_CANCELLED` (an expired link keeps `FORM_EXPIRED`). `CustomerFormView.discount` carries the stall discount already taken off `total`.

### Per-day painting hours (v1.1)

`GET /api/painting-days?from=&to=` returns effective numeric `openHour` / `closeHour` with the existing date/open/maxPaintings/booked fields. Staff PATCH accepts both optional hour values together, in quarter-hour steps from 00:00 through 23:45, end after start. Omitting both preserves any override. V11 stores nullable overrides; unset dates inherit the preferred market/home painting window. These values never modify market pickup times. Existing bookings remain when the owner narrows a window or capacity. Automatic suggestions, manual sales and moves use the painting hours; manual bookings retain the existing ability to exceed the daily count/closed suggestion limit. Agenda derives its board extent from the effective window plus all existing slots.

Marking an item `finished` releases its future painting time. On the painting date it can also shorten the recorded session to Vienna time rounded up to the quarter-hour. Completion before the start records a 15-minute session ending at that time. The daily `booked` count tracks active sessions. Reopening keeps the recorded interval and fails with 409 if another session already occupies the remaining time.

### Item handover, cancellation and QR receipt (v1.1)

- `PATCH /api/orders/{id}/handed-over` accepts `{ handedOver, itemIds? }`; omitted IDs retain the whole-order operation. V8 adds per-item handover; the order completes when the last item is handed over. Deliveries keeps one complete cart across dates, destinations and partial handovers. Date, destination and production filters select matching items for enabled controls and default batch selection; other cart items stay visible. Balance collection remains order-wide.
- `POST /api/orders/{id}/cancel` retains the order and optional reason (V9), returns eligible stock and excludes its reservations. V10 adds a maximum of two pending checkouts per client-IP hash (`request.getRemoteAddr()`), with 15-minute application reservations; exceeding the cap returns `PENDING_CHECKOUT_LIMIT`. V8–V11 are already applied in production and are preserved byte-for-byte from `release/v1.1`; invoice schema changes now use V12. Production runs Flyway V1–V17.
- The waiting QR sale reads the existing `GET /api/orders/{id}/bundle` serially, at 5-second intervals; failures back off to 10/20/30 seconds. It stops once all custom items have `formComplete`, shows **Form received**, and provides order details. Focus/visibility can refresh. No new receipt endpoint or sent-notification claim is involved.
- A successful public form submit goes directly to Track with a focused saved notice and bypasses the decorative wipe. The Track reading card stays opaque throughout its entrance.

## Legacy Vienna delivery and SMTP

`GET /api/shop/config` adds `deliveryWindowStart: "18:00"` and `deliveryWindowEnd: "20:00"` (configurable `HH:mm`, Europe/Vienna). `GET /api/track/{code}` → `when`, and `GET /api/forms/{token}` → each `handoffs` entry, expose Vienna delivery as `{ kind: "vienna", date, fromHour: 18, toHour: 20, marketName: null, untilHour: null }`. Existing fields and the `vienna` discriminator stay compatible; market pickup `fromHour`/`untilHour` retain their meaning, and `toHour` is null/absent there. TypeScript fields added for older-server compatibility are optional. HTTP methods pass JSON through with no adapter changes; mock config/Track/form return the same new fields. This window applies to legacy Vienna deliveries.

`GET /api/shop/config` also returns `confirmationEmail` (boolean): true only when SMTP (`MAIL_HOST` + `awg.mail.from`) is configured. The thanks page shows "Ich habe dir eine E-Mail mit deinem Bestellcode geschickt…" only then. Without seller data the e-mail is a payment confirmation (subject "Danke für deine Bestellung · Code …"), never an invoice.

Invoices use `V12__invoices.sql`. They run entirely behind existing payment/handover endpoints; no new public endpoint or sensitive invoice data appears in Track. See `contracts-and-dtos.md` and `deploy.md` for numbering, mail retries and seller configuration.


## Public form compatibility

The current public UI remains the three-screen flow (Design → Delivery/contact → Review), with one page per ornament, tile picker, optional paid back name and no separate pet-name field or mobile design substeps. `petName` is optional; a paid back name also supplies it. The API retains existing legacy fields. Track consumes cancellation and per-item handover data while retaining the newer public layout. The public Track UI offers a lookup only. The legacy address PATCH is still in the backend with form-token authorization.

`GET /api/track/{code}` adds `discount` (2026-11-27): the stall discount in euros (`0` when none). Item `cost` stays the list price and `total` is what was charged, so Track shows a «Rabatt» line. Optional in TypeScript for older servers.

## Send link: a stall sale paid online (2026-12-10, Flyway V26)

Owner: customers who order by WhatsApp. Staff create the sale, fill in what the customer already sent and ask for an
online payment (full balance, or a deposit); the customer completes the form and pays with Stripe. Until it is paid the
order is held. Plan and corner cases: `tasks/send-link-plan-2026-12-10.md`.

Staff (bearer):
- `PUT /api/orders/{id}/online-payment` `{ mode: "full" | "deposit", deposit?: number }` → `Order`. Deposit defaults to
  50 % of the total, must be > 0 and < total, only on an unpaid order (`400 ONLINE_DEPOSIT_PAID`). Post orders may pay a
  deposit too (owner, 2026-12-11): the rest is asked with a second request in `full` before shipping. `409 WEB_ORDER`, `409 ALREADY_PAID`, `409 ALREADY_HANDED_OVER`,
  `409 ORDER_CANCELLED`, `503 ONLINE_PAYMENT_UNAVAILABLE` (Stripe keys missing). Changing the amount closes an open
  Stripe page.
- `DELETE /api/orders/{id}/online-payment` → `Order`: stop asking; the hold ends.
- `PUT /api/orders/{id}/customer-details` (multipart like the QR form: part `payload` + files `photo-{id}`) →
  `CustomerFormView`. Every field optional; blank never overwrites; absent item rows stay; empty photo lists allowed;
  never marks the form submitted nor sends e-mail. `noEmail` / `noPhone` (staff form only, elderly customers):
  `true` ticks it and clears the stored value, `false` unticks it, absent keeps it; a value typed in the same save wins
  and unticks it. `Customer` carries `noEmail` / `noPhone`; a ticked one counts as given (never type a made-up address).
- New sale never asks the Post address (owner, 2026-12-10), not even with a ready-made piece in the parcel: it comes
  from Customer details or the customer's form.
- `Order.onlinePayment`: `{ mode, amountDue, deposit, requestedAt, overdue, depositValid, processing }` or null;
  `Order.onlinePaymentReview` (paid online but not recorded: check Stripe; «Mark reviewed» clears it).
  `OrderSummary` adds `awaitingOnlinePayment`, `onlinePaymentRequestedAt`, `onlinePaymentReview` and
  `photosMissingPaintDate` (first paint day of a personalised ornament still without photos, not started). Needs
  attention lists it from two days before that day (a customer who took the QR home).
- Hold: starting a painting → `409 ONLINE_PAYMENT_PENDING` (one already under way may finish); handover without
  `collectMethod` → `409 ONLINE_PAYMENT_PENDING`; with it, the request ends. While a request is open, `/payment-state`
  paid or deposit → `409 ONLINE_PAYMENT_OPEN` (owner, 2026-12-11: the customer could pay twice; money is taken at
  handover or after stopping the request), except for online money under review (`onlinePaymentReview`), which it
  records and clears together with the request. A cancellation and a price that leaves nothing to pay (paid, or
  0 €) end the request too; `/payment-state` unpaid keeps it and closes the open page.
- Post handover (`/handed-over` with a Post item not yet shipped): without an address → `409 POST_ADDRESS_MISSING`;
  with money still owed and no `collectMethod` → `409 POST_BALANCE_DUE` (the iPad already asked for it); without a
  tracking number (none sent, blank, and none saved before) → `400 POST_NUMBER_REQUIRED` with `field: "trackingNumber"`
  (owner, 2026-12-19: never to Post without its number; without one the only way is `byHand: true`). A blank
  `trackingNumber` never wipes the number of a parcel with Post (same 400); only an undo (`handedOver: false`) may clear
  it. A number for a parcel closed by V30 → `409 POST_DELIVERED`. Needs
  attention lists Post orders without an address from two days before painting (`OrderSummary.postAddressMissing`).
- `PUT /api/orders/{id}/customer-details` after painting has started saves the contact and the Post address, ignores
  item changes and refuses new photos (`409 FORM_LOCKED`); after handover it refuses everything. `GET /api/forms/{token}`
  never carries `noEmail`/`noPhone` (always false there).
- A card payment can land while staff act: every change to what is owed (payment state, price, request, stop,
  collect at handover, cancel) first closes the open Stripe page; if Stripe says it was paid meanwhile the change is
  refused with `409 ONLINE_PAYMENT_ARRIVED` and the webhook records the payment against the unchanged order. A delayed
  payment on its way (`onlinePayment.processing`) never blocks staff (it can take days or fail without a webhook):
  money that arrives after staff changed what is owed goes to review. It holds only the customer's link of the same
  request (`409 ONLINE_PAYMENT_PROCESSING`); Stop and a new request free it. Stripe unreachable refuses staff changes
  with `502` (nothing changes, try again).
- Under review (`onlinePaymentReview`): the customer cannot pay again, staff cannot request again
  (`409 ONLINE_PAYMENT_REVIEW`) nor collect at handover (`409 PAYMENT_PENDING`).
- Needs attention adds orders unpaid 48 h after the request and orders with `onlinePaymentReview`.

Customer (public, the form token from the customer's link, rate limited):
- `GET /api/pay/{token}` → `{ code, state: "due" | "changed" | "settled" | "none" | "review" | "processing", mode,
  amountDue, total, amountPaid, balanceAfter, available }`. `review`: a payment staff must check; `processing`: a
  delayed method (e.g. SEPA) is on its way. Dead links answer like the form (`404`, `FORM_CANCELLED`, `FORM_EXPIRED`).
- `POST /api/pay/{token}` `{ locale?: "de" | "en" }` → `{ checkoutUrl }` (Stripe, one hour). A second call reuses the
  open page; the amount always comes from the order. `409 ONLINE_PAYMENT_DONE`, `ONLINE_PAYMENT_NOT_REQUESTED`,
  `ONLINE_PAYMENT_CHANGED` (a deposit no longer fits a changed total), `ONLINE_PAYMENT_REVIEW`,
  `ONLINE_PAYMENT_PROCESSING`. Success and cancel both return to
  `/track/{code}?payment=done|cancelled`: no form token reaches Stripe, and returning is not proof of payment.

Webhook: sessions with `metadata.purpose = send_link` (or a stored session id) go to `OnlinePaymentService`; nothing on
that path deletes or releases an order. Paid → `DEPOSIT`/`PAID`, method card, request cleared; an e-mail Stripe asked
for is kept when the order had none. Complete but unpaid (delayed method) → session `PROCESSING` until
`async_payment_succeeded` (recorded) or `async_payment_failed` (link free again). Wrong amount, paid twice, a cancelled
order or a paid session without a row → `onlinePaymentReview`. A job every 5 minutes reconciles open sessions past
their hour and delayed payments whose result webhook may be lost (paid → recorded; still unconfirmed after 10 days →
review), one transaction per session. Every writer of the order's payment fields takes the schedule lock and the order's row lock
(`findForHandover`); the customer form takes the row lock.
E-mail: one order confirmation per order (`orders.confirmation_sent`, decided when the event is published). While the
online payment is open it waits; on payment the customer gets it, or «Zahlung erhalten» if they already had it (e.g.
staff typed the e-mail in New sale). Since V26 a form completed after a confirmation no longer sends a second one. Mock: `pay.start` pays at once and returns `/track/{code}?payment=done`.

### Pre-orders (2026-12-14)

`PUT /api/prices/preorder` with `{ "paintFrom": "2027-03-01", "now": false }` saves the day pre-orders are painted from; `{ "paintFrom": null }` removes it. `now: true` starts them at once. It returns the prices with `preorderPaintFrom` and `preorderNow` and leaves the price `revision` alone, so an open price form gets no conflict.

Pre-orders take over on their own when the season cannot take even one ornament (no Post plan and no pickup day) or is over, or at once with `now`. While they have, `GET /api/shop/config` returns `preorderFrom` (the painting day) and `preorderShipsFrom` (the first day of the month an ornament ordered now would leave, from the same plan as the quote; null when none fits), and `seasonOver` stays false; both are null while the season is on sale and optional in TypeScript for older servers.

`POST /api/shop/shipping-quote` returns `preorder: true` when the plan is a pre-order: painted from that day on, without the "arrives before Christmas" limit, planned up to `awg.shop.max-days-ahead` days from the pre-order day. The public pages then show the month of `collectionDate` and no dates. A Post checkout sends `preorder: true` (instead of `expectedArrivalTo`) to accept a pre-order; if what the customer accepted is no longer what the plan gives (season date became a pre-order, or the reverse, or the date slipped) it answers 409 `SHIPPING_WINDOW_CHANGED`. With `now`, `POST /api/shop/pickup-days` returns an empty list and a pickup checkout is refused with 400 `PICKUP_DAY_INVALID`.

**Attribution (V28, 2026-12-15).** The checkout may send `attribution: { source, medium, campaign, content, term, referrerHost, landingPath }`, read by the shop from the `utm_*` tags of the arrival link, the referring host and the first page (kept in memory for the visit, no cookie or storage). Every value is optional and at most 300 characters (400 `VALIDATION` above); the server lowercases the tags, drops anything but letters, digits and `._+/:-`, cuts them to 100 characters, keeps a referrer only if it is a plain host and a landing path only without its query. `OrderDto.attribution` returns the stored values, or `null`. `GET /api/stats` adds `webSources: [{ source, campaign, orders, revenue }]`: paid web orders by UTM source, else referring host, else `"direct"`, most orders first. The MCP tool `get_sales_stats` returns the same statistics without the daily rows. Order links (`/form`, `/pay`, `/track`, `/waitlist`) are stored as that prefix only, never with their token. `POST /api/shop/checkout/{code}/abandon` with the order's `X-Form-Token` now answers 200 with the abandoned order's attribution (204 when there is none or the token does not match), so the retry after a cancelled Stripe payment keeps the source.

The pre-order checkout also sends `expectedShipMonth` (`"2027-03"`, the month shown): a plan that ships in a later month answers 409 `SHIPPING_WINDOW_CHANGED`. `expectedShipMonth` is required with `preorder: true`. The season page sends `preorder: false` with `expectedArrivalTo`: a pre-order plan then answers 409 whatever its dates. A client from before pre-orders sends only `expectedArrivalTo` and confirms the pre-order by its dates. While the season can still take one ornament there is no pre-order for any cart. `paintFrom` must be today or later and at most 18 months ahead (400 `VALIDATION`, field `paintFrom`); the saved day may be re-sent after it has passed.

While a pre-order has not been handed to the Post, the public track view carries no planned day: `when.date` is the first of the shipping month, and `arrivalFrom`/`arrivalTo`/`delivery.deliveryDate` are null. The customer form (`GET /api/forms/{token}`) follows the same rule for `handoffs` and the items' `delivery`. On hand-over the hand-off day and the arrival range are counted from that day; undoing it puts the ornament back on what is still to leave, or on the next collection. A closed shop reports `preorderFrom` only when staff started pre-orders.

A pre-order sets `orders.preorder`; `OrderDto.preorder` exposes it, and `TrackWhen.preorder` is true until the parcel is handed to the Post. Customer e-mails and the payment confirmation then say "Versand ab März 2027" instead of the arrival range. Staff sales and the staff Post cutoff are unchanged.

## Post shipments (2026-12-18/19, Flyway V29)

- `GET /api/shipments` → `{ today, lateToShip, checkedAt, postDown, sent: Row[], delivered: Row[], toShipRows: ToShipRow[] }`. `postDown`: post.at has not answered for three checks in a row. `lateToShip`: orders whose Post day passed and are still at home.
- `Row`: `orderId, code, customerName, phone, address` ("street, door · postcode city"), `ornaments, city, sentOn, trackingNumber, trackingUrl, statusKey` (post.at key), `status` (staff text), `statusDetail` (post.at's own line), `statusPlace, statusAt, checkedAt, deliveredAt, delivery` (`hand | mailbox | parcel_box | post_office | other`), `attention, reason` (`returned | unknown | pickup | uncollected | stalled`), `mail` (`pickup | delivery`: the parcel e-mail the customer got last) with `mailAt`, and `note`. A returned or unknown parcel stays in `sent` even after post.at says delivered.
- Deliveries redesign (owner, 2026-12-19). `Row` also carries, for the staff page only: `arrivalFrom, arrivalTo` (ISO dates or null: the estimated arrival given to the customer), `numberTold` (boolean: the customer was e-mailed this tracking number), `pickupMailedAt` (instant or null: e-mailed that it waits at the post office), `noMailReason` (`noEmail | later | undated | tooOld` or null: no e-mail address on file; for a delivered parcel without the thank-you, it goes at a later check, post.at gave the delivery no time of its own, or it was learnt too late to write about it), `petNames` (string[], possibly empty), `photoUrl` (or null), `createdAt` (when the order was placed) and `due` (number, only when the balance is above 0, else null). `delivery` can also be `by_hand`. Since 2026-12-19 every parcel in `sent` has a tracking number (`noNumber` is gone). Parcels handed to Post without a number before that were closed by Flyway V30 as delivered, silently (no customer e-mail, no owner alert, never checked again): in `delivered` they carry `statusKey: "closed"`, `status: "Delivered"`, `delivery: "other"` (label it plainly "Delivered": how it ended is unknown, never "by you"), `trackingNumber: null`, `mail: null`, `noMailReason: null` (also without an e-mail address on file); Track shows them `delivered`. `POST /by-hand` and `PUT /tracking-number` refuse them with `409 POST_DELIVERED`.
- `ToShipRow` (staff only; cancelled, anonymized and unconfirmed web checkouts are left out): `orderId, code, customerName, phone` (or null), `itemIds` (string[]: the Post ornaments still at home; send exactly these to `PATCH /api/orders/{id}/handed-over`, with `trackingNumber` or `byHand: true`), `ornaments` (their count), `petNames, photoUrl, createdAt`, `postDay` (earliest Post collection day or null), `late` (that day passed), `ready` (every one of them painted), `preorder`, `waitingForPhotos` / `waitingForName` (an unpainted custom ornament still lacks its photos / its back name), `addressMissing` (no street, postcode and city), `address` ("street, door · postcode city" or null), `city`, `arrivalFrom, arrivalTo`, `due` (number when above 0, else null), `paymentPending` (an online payment is requested and not settled, or a paid one waits for a check in Stripe). `sentWithoutNumber` and `sentOn` were removed on 2026-12-19: a parcel that left is never to ship. Order: by `postDay` (late first, none last), then `createdAt`. No date filter. The Post weekdays for a "Post days" hint come from `GET /api/prices` → `postCollectionDays` (staff).
- `GET /api/orders/{id}/bundle` adds `parcel` (null without a Post ornament, or for a cancelled, anonymized or unconfirmed web order): `{ stage: "toShip" | "inProgress" | "delivered", toShip: ToShipRow | null, shipped: Row | null }`. `toShip` is set while Post ornaments are at home, `shipped` once every Post ornament left (`delivered` also for a parcel closed by V30); a returned parcel is `inProgress`. The MCP connector keeps its own output: `list_shipments` rows show only the fields listed above `Deliveries redesign`, and `get_order` never includes `parcel`.
- `POST /api/shipments/check` asks post.at first (skipped within 2 minutes of the last check) and returns the same body. The mock never knows a state (`status` null, `delivered` empty).
- `PUT /api/shipments/{orderId}/note` with `{ note }` → 204. Up to 300 characters after trimming; a blank note removes it. 400 `VALIDATION` when it is longer or the order has no Post parcel, 404 for an unknown order, 409 when the order is cancelled, the parcel has not left yet or its details were erased by the data retention.
- `POST /api/shipments/{orderId}/by-hand` → 204 for a parcel that left without a number (older endpoint: since 2026-12-19 none can be in that state). 409 when the parcel has not left, has a tracking number (`POST_HAS_NUMBER`), is already delivered or closed by V30 (`POST_DELIVERED`), or the order is cancelled. `PATCH /api/orders/{id}/handed-over` also accepts `byHand: true` for a Post parcel still at home: no tracking number (400), no address needed, the rest of the balance with `collectMethod` as usual, no "on its way" e-mail.
- `PUT /api/shipments/{orderId}/tracking-number` with `{ trackingNumber }` → 204, to correct the number of a parcel that already left (409 otherwise, `POST_BY_HAND` / `POST_DELIVERED` for one delivered by hand / closed by V30; 400 `POST_NUMBER_REQUIRED` for a blank number, 400 `VALIDATION` for a malformed one). The customer gets the corrected number by e-mail at the next check of post.at, once post.at knows it; the response promises nothing.
- Public `GET /api/track/{code}` adds `parcelState` (`onTheWay | outForDelivery | pickup | delivered`, absent before the first scan or for a parcel coming back) and `parcelDelivery` (as `delivery` above, only when delivered).

