/** Taps closer together than this are one impatient double tap, not a second try. */
export const PICKER_DOUBLE_TAP_MS = 400
/** A second try this soon after the first means no picker came up in between: nobody opens, closes and reopens one this fast. */
export const PICKER_RETAP_MS = 2000
/** Three tries in this time with no answer, for a browser that does not report a closed picker. Older tries are forgotten. */
export const PICKER_WINDOW_MS = 20_000

/**
 * A picker that opened always answers, with a choice or a cancel, and covers the page until it does. Tries that
 * get no answer mean the phone did not open it. `taps` are the unanswered tries so far; returns the ones still
 * counted after a tap at `now`, and whether they add up to a picker that is not opening.
 */
export function countPickerTap(taps: readonly number[], now: number): { taps: number[]; stuck: boolean } {
  const recent = taps.filter(at => at <= now && now - at < PICKER_WINDOW_MS)
  const last = recent[recent.length - 1]
  if (last !== undefined && now - last < PICKER_DOUBLE_TAP_MS) return { taps: recent, stuck: false }
  const counted = [...recent, now]
  const quickRetry = counted.length >= 2 && now - counted[counted.length - 2] <= PICKER_RETAP_MS
  return { taps: counted, stuck: counted.length >= 3 || quickRetry }
}
