const PREFIX = 'awg-form-token:'
const MAX_AGE_MS = 45 * 24 * 60 * 60 * 1000
const tokenKey = (code: string) => PREFIX + code.trim().toUpperCase()

/** The stall's own devices keep no customer link: a signed-in browser, or a form handed over on the stall iPad. */
function staffDevice(): boolean {
  try { return !!localStorage.getItem('awg-staff-token') } catch { return true }
}

/**
 * A customer sent their form or paid a web order on this phone: it keeps the way back to that order.
 * `sent` is false only for a form that was opened and not sent yet (noteFormOpened).
 */
export function rememberFormToken(code: string, token: string, persist = true, now = Date.now()): void {
  write(code, token, persist, now, true)
}

/**
 * The customer's own phone opened its form. It keeps the link from then on (owner, 2026-12-06): a customer who
 * closes the form before sending it, or opens the site again at home, must get back to it without the QR code
 * at the stall. An entry already kept for this link keeps its date, so opening the form does not extend it;
 * only `seenAt` moves, which says which order this phone looked at last.
 */
export function noteFormOpened(code: string, token: string, sent: boolean, persist = true, now = Date.now()): void {
  const kept = persist && !staffDevice() ? readEntry(tokenKey(code), now) : null
  write(code, token, persist, kept?.token === token ? kept.savedAt : now, sent || (kept?.token === token && kept.sent), now)
}

/**
 * The form behind this link takes nothing more from this phone: it was sent from another device, or it closed
 * because painting began. The site stops leading back to it; the link itself stays for Track.
 */
export function settleFormLink(token: string, now = Date.now()): void {
  if (staffDevice()) return
  for (const key of formTokenKeys()) {
    const entry = readEntry(key, now)
    if (entry?.token !== token || entry.sent) continue
    try { localStorage.setItem(key, JSON.stringify({ ...entry, sent: true })) } catch { /* Storage unavailable. */ }
  }
}

function write(code: string, token: string, persist: boolean, savedAt: number, sent: boolean, seenAt = savedAt): void {
  try {
    if (!persist || staffDevice()) {
      forgetFormToken(code)
      return
    }
    localStorage.setItem(tokenKey(code), JSON.stringify({ token, savedAt, sent, seenAt }))
  } catch { /* Storage is optional; the customer can use the original form link. */ }
}

/** Nothing on a stall device, whatever an earlier visitor of that browser left behind. */
export function readFormToken(code: string, now = Date.now()): string | null {
  if (staffDevice()) return null
  return readEntry(tokenKey(code), now)?.token ?? null
}

/** `savedAt` starts the 45 days and never moves for the same link; `seenAt` is the last time this phone opened or sent it. */
type Entry = { token: string; savedAt: number; sent: boolean; seenAt: number }

function readEntry(key: string, now: number): Entry | null {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return null
    try {
      const entry: unknown = JSON.parse(raw)
      if (entry && typeof entry === 'object' && 'token' in entry && 'savedAt' in entry
        && typeof entry.token === 'string' && entry.token.length > 0
        && typeof entry.savedAt === 'number' && Number.isFinite(entry.savedAt)
        // An entry written before 2026-12-06 has no `sent`: it was only kept after a successful send.
        && entry.savedAt > 0 && entry.savedAt <= now && now - entry.savedAt < MAX_AGE_MS) {
        const seenAt = 'seenAt' in entry && typeof entry.seenAt === 'number' && entry.seenAt >= entry.savedAt && entry.seenAt <= now ? entry.seenAt : entry.savedAt
        return { token: entry.token, savedAt: entry.savedAt, sent: !('sent' in entry) || entry.sent !== false, seenAt }
      }
    } catch { /* Undated legacy tokens cannot be safely migrated. */ }
    localStorage.removeItem(key)
  } catch { /* Storage unavailable. */ }
  return null
}

export type KnownOrder = { code: string; token: string; sent: boolean }

/** The orders this phone holds a link for, the one it opened or sent last first. Nothing on a stall device. */
export function knownOrders(now = Date.now()): KnownOrder[] {
  if (staffDevice()) return []
  return formTokenKeys()
    .flatMap(key => { const entry = readEntry(key, now); return entry ? [{ code: key.slice(PREFIX.length), ...entry }] : [] })
    .sort((a, b) => b.seenAt - a.seenAt)
    .map(({ code, token, sent }) => ({ code, token, sent }))
}

/** A link that stopped working for good (cancelled, expired, not valid) is not offered again. */
export function forgetFormLink(token: string): void {
  for (const key of formTokenKeys()) {
    try { if (readEntry(key, Date.now())?.token === token) localStorage.removeItem(key) } catch { /* Storage unavailable. */ }
  }
}

export function forgetFormToken(code: string): void {
  try { localStorage.removeItem(tokenKey(code)) } catch { /* Storage unavailable. */ }
}

function formTokenKeys(): string[] {
  try {
    return Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
      .filter((key): key is string => key !== null && key.startsWith(PREFIX))
  } catch { return [] }
}

/** Prune on app startup as well as on read; reads never extend the lifetime. */
export function pruneFormTokens(now = Date.now()): void {
  for (const key of formTokenKeys()) readEntry(key, now)
}

/** Logout also removes legacy entries, including tokens belonging to other orders. */
export function clearFormTokens(): void {
  for (const key of formTokenKeys()) {
    try { localStorage.removeItem(key) } catch { /* Storage unavailable. */ }
  }
}
