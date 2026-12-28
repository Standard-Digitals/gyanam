import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/prisma';
import { loadMailConfig } from '@/lib/mail/config';
import { mailQueue } from '@/lib/mail/notify';
import * as T from '@/lib/mail/templates';
import { buildDigest, digestRecipients, istDay, type DigestLead } from '@/lib/leadDigest';
import { formatIst } from '@/lib/assistant/capture';

/**
 * The counsellors' morning email: follow-ups due, new leads, codes about to lapse. Called once a day by the server's cron
 * (see docs/email-setup.md), protected by CRON_SECRET like /api/cron/mail. Sent to MAIL_DIGEST_TO, or to the admin
 * alert addresses if that is not set. A day with nothing to report sends nothing, and calling it twice sends once.
 */
function authorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const a = Buffer.from(req.headers.get('authorization') ?? '');
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

const DAY_MS = 24 * 60 * 60 * 1000;

async function run(req: NextRequest) {
  if (!process.env.CRON_SECRET || process.env.CRON_SECRET.length < 16) {
    return NextResponse.json({ error: 'CRON_SECRET is not set (at least 16 characters)' }, { status: 503 });
  }
  if (!authorised(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const now = new Date();
  const open = { in: ['NEW', 'CONTACTED'] as ('NEW' | 'CONTACTED')[] };
  const leads: DigestLead[] = await prisma.lead.findMany({
    where: {
      OR: [
        { status: open, nextFollowUpAt: { not: null } },
        { createdAt: { gt: new Date(now.getTime() - DAY_MS) } },
        { status: open, offerExpiresAt: { gt: now, lte: new Date(now.getTime() + DAY_MS) } },
      ],
    },
    select: { id: true, fullName: true, phone: true, targetExam: true, source: true, status: true, assignedTo: true, nextFollowUpAt: true, offerCode: true, offerExpiresAt: true, createdAt: true },
    take: 300,
  });

  const digest = buildDigest(leads, now);
  if (!digest) return NextResponse.json({ sent: 0, reason: 'nothing to report' });

  const cfg = loadMailConfig();
  const day = istDay(now);
  const row = (l: DigestLead, note: string): T.DigestRow => ({ fullName: l.fullName, phone: l.phone, targetExam: l.targetExam, assignedTo: l.assignedTo, note });
  const mail = T.adminLeadsDigest(
    {
      day,
      dueFollowUps: digest.dueFollowUps.map((l) => row(l, l.nextFollowUpAt ? `follow-up ${l.nextFollowUpAt.toISOString().slice(0, 10)}` : '')),
      newLeads: digest.newLeads.map((l) => row(l, l.offerCode ? `took the ${l.offerCode} offer` : '')),
      offersLapsingSoon: digest.offersLapsingSoon.map((l) => row(l, `${l.offerCode} lapses ${l.offerExpiresAt ? formatIst(l.offerExpiresAt) : ''}`)),
    },
    cfg.siteUrl
  );

  const results: Record<string, string> = {};
  for (const to of digestRecipients(process.env.MAIL_DIGEST_TO, cfg.adminTo)) {
    results[to] = await mailQueue.enqueue({ template: 'admin_leads_digest', to, mail, dedupeKey: `leads_digest:${day}:${to}`, admin: true });
  }
  return NextResponse.json({ day, due: digest.dueFollowUps.length, new: digest.newLeads.length, lapsing: digest.offersLapsingSoon.length, results });
}

export const GET = run;
export const POST = run;
