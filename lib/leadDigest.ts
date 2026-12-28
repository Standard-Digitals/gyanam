/**
 * What the counsellors need to see each morning, worked out from the leads. Plain functions with no I/O, so the rules
 * (what counts as due, new, or about to lapse) are easy to test; the cron route fetches the leads and sends the email.
 */

export interface DigestLead {
  id: string;
  fullName: string;
  phone: string;
  targetExam: string | null;
  source: string;
  status: string;
  assignedTo: string | null;
  nextFollowUpAt: Date | null;
  offerCode: string | null;
  offerExpiresAt: Date | null;
  createdAt: Date;
}

export interface Digest {
  /** Follow-up day is today (in India) or already past, on a lead that is still open. */
  dueFollowUps: DigestLead[];
  /** Leads that arrived in the last 24 hours. */
  newLeads: DigestLead[];
  /** Open leads whose 5% code stops being honoured within the next 24 hours. */
  offersLapsingSoon: DigestLead[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Today's date in India as YYYY-MM-DD, whatever time zone the server runs in. */
export function istDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const isOpen = (l: DigestLead) => l.status === 'NEW' || l.status === 'CONTACTED';

/** Null when there is nothing to report, so no email is sent on a quiet day. */
export function buildDigest(leads: DigestLead[], now: Date): Digest | null {
  const today = istDay(now);
  // A follow-up day is stored as that calendar day at midnight UTC, so its date part is the day the counsellor picked.
  const dueFollowUps = leads.filter((l) => isOpen(l) && l.nextFollowUpAt !== null && l.nextFollowUpAt.toISOString().slice(0, 10) <= today);
  const newLeads = leads.filter((l) => now.getTime() - l.createdAt.getTime() < DAY_MS && l.createdAt.getTime() <= now.getTime());
  const offersLapsingSoon = leads.filter(
    (l) => isOpen(l) && l.offerCode !== null && l.offerExpiresAt !== null && l.offerExpiresAt.getTime() > now.getTime() && l.offerExpiresAt.getTime() - now.getTime() <= DAY_MS
  );
  if (dueFollowUps.length === 0 && newLeads.length === 0 && offersLapsingSoon.length === 0) return null;
  const byDueDate = (a: DigestLead, b: DigestLead) => (a.nextFollowUpAt?.getTime() ?? 0) - (b.nextFollowUpAt?.getTime() ?? 0);
  return {
    dueFollowUps: dueFollowUps.sort(byDueDate),
    newLeads: newLeads.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    offersLapsingSoon: offersLapsingSoon.sort((a, b) => (a.offerExpiresAt?.getTime() ?? 0) - (b.offerExpiresAt?.getTime() ?? 0)),
  };
}

/** Who should get the digest: the digest list if one is set, otherwise the same people as the instant alerts. */
export function digestRecipients(digestTo: string | undefined, adminTo: string[]): string[] {
  const own = (digestTo ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return own.length > 0 ? [...new Set(own)] : adminTo;
}
