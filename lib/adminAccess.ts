/**
 * What each staff role may open in the admin. Plain functions with no imports, because the middleware (which cannot use the
 * database) and the browser both use them.
 *
 * Only the Counsellor role is restricted: a counsellor works on leads and nothing else. The other roles keep the access they
 * have always had (every admin page).
 */

/** The one admin page and the APIs a counsellor needs: updating a lead, reading its chat, and changing their own password. */
const COUNSELLOR_PAGE = '/admin/leads';
const COUNSELLOR_API = /^\/api\/admin\/leads\/[^/]+(?:\/chat)?$/;
const OWN_PASSWORD_API = '/api/admin/account/password';

export function canAccess(role: string, pathname: string): boolean {
  if (role !== 'counsellor') return true;
  const path = pathname.replace(/\/+$/, '') || '/';
  return path === COUNSELLOR_PAGE || COUNSELLOR_API.test(path) || path === OWN_PASSWORD_API;
}

/** A counsellor sees the leads assigned to them, and the ones nobody has taken yet so that someone can pick them up. */
export function counsellorMayHandle(email: string, assignedTo: string | null): boolean {
  return assignedTo === null || assignedTo.toLowerCase() === email.toLowerCase();
}

/** The same rule as a database filter. Emails are compared without regard to capital letters. */
export function counsellorLeadFilter(email: string) {
  return { OR: [{ assignedTo: { equals: email, mode: 'insensitive' as const } }, { assignedTo: null }] };
}
