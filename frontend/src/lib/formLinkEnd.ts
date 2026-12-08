export type FormLinkEnd = 'expired' | 'cancelled' | 'invalid' | 'locked' | null

/** Why a form link answers with an error for good; null for anything a retry can fix (no signal, a busy server). */
export function formLinkEnd(error: unknown): FormLinkEnd {
  const problem = error as { code?: string; status?: number; message?: string } | null
  if (problem?.code === 'FORM_EXPIRED') return 'expired'
  // Staff cancelled this order (often to change the sale): the customer needs the new QR code, not this link.
  if (problem?.code === 'FORM_CANCELLED') return 'cancelled'
  if (problem?.code === 'FORM_LOCKED') return 'locked'
  if (problem?.status === 404 || problem?.code === 'NOT_FOUND' || problem?.message === 'This form link is not valid.') return 'invalid'
  return null
}

/**
 * Whether this phone should stop keeping the link: only on the app's own word that the link is over.
 * A bare 404 (a proxy mid-deploy, a wrong environment) shows the "not valid" page but forgets nothing:
 * forgetting cannot be undone, and the customer would lose the way back to a form that still exists.
 */
export function formLinkGone(error: unknown): boolean {
  const problem = error as { code?: string; message?: string } | null
  return problem?.code === 'FORM_CANCELLED' || problem?.code === 'FORM_EXPIRED'
    || problem?.code === 'NOT_FOUND' || problem?.message === 'This form link is not valid.'
}
