import type { Attribution } from '../domain/types'

/**
 * Where this visit came from: the UTM tags of the link the visitor arrived with, the host of the referring site and
 * the first page opened. Kept in memory for the visit only (no cookie, no storage, so no consent banner is needed)
 * and sent with the shop checkout. The first page of the visit wins; later in-app navigation does not change it.
 */

const UTM_KEYS: Record<string, keyof Attribution> = {
  utm_source: 'source',
  utm_medium: 'medium',
  utm_campaign: 'campaign',
  utm_content: 'content',
  utm_term: 'term',
}
const MAX = 100

let captured: Attribution | null | undefined

function clip(value: string | null): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed.slice(0, MAX) : undefined
}

/** Reads the visit's source from a URL and a referrer; pure so it can be tested. */
export function readAttribution(href: string, referrer: string): Attribution | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  const out: Attribution = {}
  for (const [param, key] of Object.entries(UTM_KEYS)) {
    const value = clip(url.searchParams.get(param))
    if (value) out[key] = value
  }
  if (referrer) {
    try {
      const ref = new URL(referrer)
      const host = ref.hostname.replace(/^www\./, '')
      const own = url.hostname.replace(/^www\./, '')
      // Our own pages and the Stripe page the customer returns from are not a source.
      if (host && host.length <= 255 && host !== own && !host.endsWith('stripe.com')) out.referrerHost = host
    } catch {
      /* not a URL: ignore */
    }
  }
  if (Object.keys(out).length === 0) return null
  out.landingPath = landingPath(url.pathname)
  return out
}

const SECRET_PREFIXES = ['/form/', '/pay/', '/track/', '/waitlist/']

/** Order links carry a secret token after the prefix, so only the prefix leaves the browser. */
export function landingPath(pathname: string): string {
  const secret = SECRET_PREFIXES.find(prefix => pathname.toLowerCase().startsWith(prefix))
  return secret ? secret.slice(0, -1) : pathname.slice(0, 200)
}

/** After a cancelled Stripe payment the page reloads without the source; the server hands back the first order's. */
export function restoreAttribution(previous: Attribution | null | undefined): void {
  if (!previous || captured) return
  captured = previous
}

/** Call once when the app starts; later calls keep the first result. */
export function captureAttribution(): void {
  if (captured !== undefined || typeof window === 'undefined') return
  captured = readAttribution(window.location.href, typeof document === 'undefined' ? '' : document.referrer)
}

/** The visit's source for the checkout, or undefined when the visitor came directly. */
export function currentAttribution(): Attribution | undefined {
  captureAttribution()
  return captured ?? undefined
}
