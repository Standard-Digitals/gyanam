import { istDay } from '@/lib/leadDigest';

/**
 * The numbers for the Lead insights page. Plain functions with no I/O, so what counts as "converted", "due" or "from chat"
 * is easy to test; the page fetches the rows and shows what this works out.
 */

export interface InsightLead {
  source: string;
  status: string;
  assignedTo: string | null;
  offerCode: string | null;
  nextFollowUpAt: Date | null;
}

export interface CounsellorRow {
  email: string;
  assigned: number;
  contacted: number;
  converted: number;
}

export interface Insights {
  total: number;
  /** Leads left in the website chat. */
  chatLeads: number;
  /** Leads that took the 5% code. */
  offersTaken: number;
  converted: number;
  /** Converted as a whole-number percentage of all leads. */
  conversionPercent: number;
  unassigned: number;
  /** Open leads whose follow-up day is today (in India) or earlier. */
  dueFollowUps: number;
  bySource: { key: string; count: number }[];
  byStatus: { NEW: number; CONTACTED: number; CONVERTED: number; CLOSED: number };
  byCounsellor: CounsellorRow[];
}

export const percent = (part: number, whole: number): number => (whole > 0 ? Math.min(100, Math.round((part * 100) / whole)) : 0);

export function summarizeLeads(leads: InsightLead[], now: Date): Insights {
  const today = istDay(now);
  const byStatus = { NEW: 0, CONTACTED: 0, CONVERTED: 0, CLOSED: 0 };
  const sources = new Map<string, number>();
  const people = new Map<string, CounsellorRow>();
  let chatLeads = 0;
  let offersTaken = 0;
  let unassigned = 0;
  let dueFollowUps = 0;

  for (const l of leads) {
    if (l.status in byStatus) byStatus[l.status as keyof typeof byStatus]++;
    sources.set(l.source, (sources.get(l.source) ?? 0) + 1);
    if (l.source === 'AI_ASSISTANT') chatLeads++;
    if (l.offerCode) offersTaken++;
    const open = l.status === 'NEW' || l.status === 'CONTACTED';
    if (open && l.nextFollowUpAt && l.nextFollowUpAt.toISOString().slice(0, 10) <= today) dueFollowUps++;
    if (!l.assignedTo) {
      unassigned++;
      continue;
    }
    const email = l.assignedTo.toLowerCase();
    const row = people.get(email) ?? { email, assigned: 0, contacted: 0, converted: 0 };
    row.assigned++;
    if (l.status === 'CONTACTED') row.contacted++;
    if (l.status === 'CONVERTED') row.converted++;
    people.set(email, row);
  }

  return {
    total: leads.length,
    chatLeads,
    offersTaken,
    converted: byStatus.CONVERTED,
    conversionPercent: percent(byStatus.CONVERTED, leads.length),
    unassigned,
    dueFollowUps,
    bySource: [...sources].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count),
    byStatus,
    byCounsellor: [...people.values()].sort((a, b) => b.assigned - a.assigned),
  };
}

export const SOURCE_LABELS: Record<string, string> = {
  AI_ASSISTANT: 'Website chat',
  HERO_QUERY: 'Home page form',
  CONTACT_FORM: 'Contact form',
  MENTORSHIP: 'Mentorship form',
  AI_MENTOR_CHAT: 'Old AI mentor chat',
};

/** The periods the page offers, in days. */
export const PERIODS = [7, 30, 90] as const;

/** The period in the address, or 30 if it is missing or not one we offer. */
export function periodFrom(value: string | string[] | undefined): number {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return (PERIODS as readonly number[]).includes(n) ? n : 30;
}
