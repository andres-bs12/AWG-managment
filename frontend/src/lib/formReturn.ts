import { knownOrders, type KnownOrder } from '../api/formTokens.ts'

const RESUMED = 'awg-form-resumed'
/** For a browser whose session storage cannot be read or written: once per page load instead of once per tab. */
const resumedHere = new Set<string>()
const same = (code: string) => code.trim().toUpperCase()

/**
 * The form this phone opened last and has not sent yet. A customer who comes back to the site is taken to it
 * instead of the home page (owner, 2026-12-06: without it they would need the QR code at the stall again).
 * Only the order the phone dealt with last counts: an older link left unsent (a sale that was cancelled and
 * made again) never takes over after the newer order was sent.
 * Once per tab: after that the home page is the home page, so the site never traps anyone in the form.
 * The home page asks only for a visit that starts there; a link inside the site that leads home never bounces.
 */
export function formToResume(): KnownOrder | null {
  const latest = knownOrders()[0]
  if (!latest || latest.sent || resumedHere.has(same(latest.code))) return null
  try { if (sessionStorage.getItem(RESUMED) === same(latest.code)) return null } catch { /* resumedHere decides. */ }
  return latest
}

/** This tab was taken to the form of this order: the home page stays the home page from now on. */
export function markFormResumed(code: string): void {
  resumedHere.add(same(code))
  try { sessionStorage.setItem(RESUMED, same(code)) } catch { /* resumedHere keeps it for this page. */ }
}
