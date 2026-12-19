type Problem = { code?: string; field?: string; message?: string }
type Locale = 'de' | 'en'

const messages: Record<string, [string, string]> = {
  PHOTO_INVALID: ['A photo could not be read. Please add it again or choose another one.', 'Ein Foto konnte nicht gelesen werden. Bitte füge es erneut hinzu oder wähle ein anderes.'],
  PHOTO_TOO_LARGE: ['A photo is too large. Please choose another one.', 'Ein Foto ist zu groß. Bitte wähle ein anderes.'],
  TOO_MANY_PHOTOS: ['These are too many photos at once. Please remove a few and send again.', 'Das sind zu viele Fotos auf einmal. Bitte entferne ein paar und sende noch einmal.'],
  TOO_LARGE: ['The photos are too large together. Please remove one and send again.', 'Die Fotos sind zusammen zu groß. Bitte entferne eines und sende noch einmal.'],
  VALIDATION: ['Please check this value.', 'Bitte überprüfe diese Angabe.'],
  NOT_FOUND: ['This item could not be found.', 'Dieser Eintrag wurde nicht gefunden.'],
  ORDER_NOT_FOUND: ['There is no order with this code. Check the letters and numbers.', 'Zu diesem Code gibt es keine Bestellung. Prüfe Buchstaben und Zahlen.'],
  FORM_EXPIRED: ['This link has expired. Write to us if you need anything.', 'Dieser Link ist abgelaufen. Schreib uns, wenn du etwas brauchst.'],
  FORM_CANCELLED: ['This order was cancelled. If you are at the stall right now, please scan the new QR code.', 'Diese Bestellung wurde storniert. Wenn du gerade am Stand bist, scanne bitte den neuen QR-Code.'],
  FORM_LOCKED: ['Painting has started or the order was handed over. Changes are no longer possible.', 'Die Bemalung hat begonnen oder die Bestellung wurde übergeben. Änderungen sind nicht mehr möglich.'],
  POSTAL_INVALID: ['Enter a four-digit Austrian postcode.', 'Gib eine vierstellige österreichische Postleitzahl ein.'],
  POSTAL_OUTSIDE_VIENNA: ['Please enter a Vienna postal code (1010–1230).', 'Bitte gib eine Wiener Postleitzahl (1010–1230) ein.'],
  SHIPPING_UNAVAILABLE: ['Post can no longer arrive before Christmas.', 'Vor Weihnachten ist kein Postversand mehr möglich.'],
  SHIPPING_WINDOW_CHANGED: ['The estimated delivery dates have changed. Please review them and try again.', 'Der voraussichtliche Zustellzeitraum hat sich geändert. Bitte prüfe ihn und versuche es erneut.'],
  SHIPPING_NEEDS_CUSTOM: ['Finished ornaments can only ship by post together with a custom ornament.', 'Fertige Kugeln können nur zusammen mit einer personalisierten Kugel per Post versendet werden.'],
  DELIVERY_DAY_INVALID: ['Please choose an available delivery date.', 'Bitte wähle einen verfügbaren Liefertermin.'],
  PAINT_NOT_AT_THIS_MARKET: ['Gaby is painting at another market today. Pick another day.', 'Gaby malt heute auf einem anderen Markt. Bitte wähle einen anderen Tag.'],
  PICKUP_DAY_INVALID: ['Please choose an available market day.', 'Bitte wähle einen verfügbaren Markttag.'],
  PICKUP_TIME_INVALID: ['Please choose an arrival time while the stall is open.', 'Bitte wähle eine Uhrzeit, zu der der Stand geöffnet ist.'],
  DAY_FULL: ['This day is full. Please choose another date.', 'Dieser Tag ist ausgebucht. Bitte wähle einen anderen Termin.'],
  RATE_LIMITED: ['Too many requests. Please try again later.', 'Zu viele Anfragen. Bitte versuche es später erneut.'],
  STOCK_CHANGED: ['Stock changed. Please reload and review your selection.', 'Der Bestand hat sich geändert. Bitte lade die Seite neu und überprüfe deine Auswahl.'],
  OUT_OF_STOCK: ['This item is out of stock. Please choose another.', 'Dieser Artikel ist ausverkauft. Bitte wähle einen anderen.'],
  MARKET_STOCK_SOLD: ['A selected ornament has already been sold. Choose another piece.', 'Eine ausgewählte Kugel wurde bereits verkauft. Bitte wähle eine andere.'],
  MARKET_STOCK_NOT_READY: ['A selected ornament is no longer Ready. Choose a ready piece.', 'Eine ausgewählte Kugel ist nicht mehr bereit. Bitte wähle eine fertige Kugel.'],
  PAYMENT_PENDING: ['Payment is still pending. Please try again later.', 'Die Zahlung ist noch ausständig. Bitte versuche es später erneut.'],
  SHOP_CLOSED: ['The shop is currently closed.', 'Der Shop ist derzeit geschlossen.'],
  // Send link: a stall sale paid online by a remote customer.
  ONLINE_PAYMENT_DONE: ['This order is already paid.', 'Diese Bestellung ist schon bezahlt.'],
  ONLINE_PAYMENT_NOT_REQUESTED: ['There is nothing to pay online for this order.', 'Für diese Bestellung ist online nichts zu bezahlen.'],
  ONLINE_PAYMENT_CHANGED: ['The amount has changed. Please write to us.', 'Der Betrag hat sich geändert. Bitte schreib uns.'],
  ONLINE_PAYMENT_UNAVAILABLE: ['Online payment is not available right now. Please try again later.', 'Online bezahlen ist gerade nicht möglich. Bitte versuche es später erneut.'],
  ONLINE_PAYMENT_ARRIVED: ['A card payment for this order just came in. Reload the order in a minute.', 'Gerade ist eine Kartenzahlung eingegangen. Lade die Bestellung in einer Minute neu.'],
  ONLINE_PAYMENT_REVIEW: ['A payment for this order is being checked. Please write to us.', 'Eine Zahlung für diese Bestellung wird geprüft. Bitte schreib uns.'],
  ONLINE_PAYMENT_PROCESSING: ['Your payment is being processed.', 'Deine Zahlung wird bearbeitet.'],
  POST_ADDRESS_MISSING: ['Add the Post address in Customer details before handing the parcel to Post.', 'Die Postadresse fehlt noch.'],
  POST_BALANCE_DUE: ['Collect the remaining balance before handing the parcel to Post.', 'Der Restbetrag ist noch offen.'],
  POST_NUMBER_REQUIRED: ['Enter the Post tracking number, or deliver the parcel by hand.', 'Die Sendungsnummer fehlt noch.'],
  POST_DELIVERED: ['This parcel is already delivered.', 'Dieses Paket wurde schon zugestellt.'],
  ONLINE_PAYMENT_OPEN: ['The customer has a payment link open. Take the money at handover, or stop the online payment first.', 'Die Online-Zahlung steht noch aus.'],
  ONLINE_PAYMENT_PENDING: ['Waiting for the online payment. Take the money at handover, or stop the online payment first.', 'Die Online-Zahlung steht noch aus.'],
  ONLINE_DEPOSIT_PAID: ['A deposit is already recorded. Ask for the rest with Full.', 'Eine Anzahlung ist schon eingetragen.'],
  WEB_ORDER: ['Web shop orders are paid in the shop.', 'Bestellungen aus dem Webshop werden im Shop bezahlt.'],
  ORDER_CANCELLED: ['This order was cancelled.', 'Diese Bestellung wurde storniert.'],
  ALREADY_PAID: ['This order is already paid.', 'Diese Bestellung ist schon bezahlt.'],
  PENDING_CHECKOUT_LIMIT: ['You already have two unpaid orders open. Complete one or wait for it to expire before trying again.', 'Du hast bereits zwei unbezahlte Bestellungen offen. Schließe eine ab oder warte, bis sie abläuft, bevor du es erneut versuchst.'],
  TOO_MANY_OPEN_CHECKOUTS: ['Too many checkouts are open. Please try again later.', 'Es sind zu viele Bestellungen offen. Bitte versuche es später erneut.'],
  PAYMENT_PROVIDER: ['Payment is temporarily unavailable. Please try again.', 'Die Zahlung ist vorübergehend nicht verfügbar. Bitte versuche es erneut.'],
  UNAUTHORIZED: ['Please sign in to continue.', 'Bitte melde dich an, um fortzufahren.'],
  FORBIDDEN: ['You do not have permission for this action.', 'Du hast keine Berechtigung für diese Aktion.'],
  CONFLICT: ['This has changed. Please reload and try again.', 'Diese Angaben haben sich geändert. Bitte lade die Seite neu und versuche es erneut.'],
  BAD_REQUEST: ['Please check your details and try again.', 'Bitte überprüfe deine Angaben und versuche es erneut.'],
}

export function apiError(error: unknown, locale: Locale, fallback: string): { text: string; field?: string } {
  const problem = error && typeof error === 'object' ? error as Problem : {}
  // Generic codes: the server's English message is more specific (e.g. "A photo is too large"), so prefer it in EN.
  const generic = !problem.code || ['BAD_REQUEST', 'VALIDATION', 'CONFLICT', 'PAINT_NOT_AT_THIS_MARKET'].includes(problem.code)
  if (locale === 'en' && generic && problem.message) return { text: problem.message, field: problem.field }
  const translation = problem.code ? messages[problem.code] : undefined
  if (translation) return { text: translation[locale === 'de' ? 1 : 0], field: problem.field }
  // Server messages are English only: German pages fall back to their own copy instead of mixing languages.
  return { text: locale === 'en' ? problem.message || fallback : fallback, field: problem.field }
}
