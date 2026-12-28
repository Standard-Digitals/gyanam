import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/prisma';
import { loadMailConfig } from '@/lib/mail/config';
import { mailQueue } from '@/lib/mail/notify';
import * as T from '@/lib/mail/templates';
import { getSiteContact } from '@/lib/data/siteSettings';
import { firstName } from '@/lib/assistant/capture';
import { offerExpired } from '@/lib/offerDeadline';
import { dueStep, eligibleForEmail, inSendWindow, SERIES_HOURS, stepDedupeKey } from '@/lib/leadFollowUps';
import { unsubscribeUrl } from '@/lib/unsubscribe';

/**
 * The follow-up emails to leads, one step at a time (24 hours, 48 hours, 5 days ... 6 months after the lead came in).
 * Meant to be called once an hour by the server's cron (see docs/email-setup.md), protected by CRON_SECRET.
 *
 * It does nothing until LEAD_FOLLOWUPS_ENABLED=1 is set. Add ?dryRun=1 to see who would get which email without sending any.
 */
function authorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const a = Buffer.from(req.headers.get('authorization') ?? '');
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

const HOUR_MS = 3_600_000;
/** Most emails one run may queue, so a mistake can never flood anyone's inbox or the mail account's daily limit. */
const MAX_PER_RUN = 100;

async function run(req: NextRequest) {
  if (!process.env.CRON_SECRET || process.env.CRON_SECRET.length < 16) {
    return NextResponse.json({ error: 'CRON_SECRET is not set (at least 16 characters)' }, { status: 503 });
  }
  if (!authorised(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const dryRun = req.nextUrl.searchParams.get('dryRun') === '1';
  if (process.env.LEAD_FOLLOWUPS_ENABLED !== '1' && !dryRun) return NextResponse.json({ enabled: false, note: 'Set LEAD_FOLLOWUPS_ENABLED=1 to turn the follow-up emails on.' });

  const now = new Date();
  if (!dryRun && !inSendWindow(now)) return NextResponse.json({ sent: 0, reason: 'outside the sending hours (9 am to 8 pm India time)' });

  const candidates = await prisma.lead.findMany({
    where: {
      status: { in: ['NEW', 'CONTACTED'] },
      emailOptOutAt: null,
      email: { not: null },
      consentChannels: { has: 'email' },
      createdAt: { gt: new Date(now.getTime() - SERIES_HOURS * HOUR_MS), lt: new Date(now.getTime() - 24 * HOUR_MS) },
    },
    select: { id: true, fullName: true, phone: true, email: true, status: true, consentChannels: true, emailOptOutAt: true, createdAt: true, targetExam: true, courseSlug: true, courseTitle: true, assignedTo: true, offerCode: true, offerPercent: true, offerExpiresAt: true },
    orderBy: { createdAt: 'asc' },
    take: 500,
  });
  const due = candidates.filter((l) => eligibleForEmail(l) && dueStep(l.createdAt, now) !== null);

  // Someone who has already joined (an account with the same phone or email that is enrolled in a course) needs no reminders.
  const users = due.length
    ? await prisma.user.findMany({ where: { OR: [{ phone: { in: due.map((l) => l.phone) } }, { email: { in: due.map((l) => l.email!.toLowerCase()), mode: 'insensitive' } }] }, select: { id: true, phone: true, email: true } })
    : [];
  const enrolled = users.length ? new Set((await prisma.enrollment.findMany({ where: { userId: { in: users.map((u) => u.id) } }, select: { userId: true } })).map((e) => e.userId)) : new Set<string>();
  const hasJoined = (l: { phone: string; email: string | null }) => users.some((u) => enrolled.has(u.id) && (u.phone === l.phone || (u.email && l.email && u.email.toLowerCase() === l.email.toLowerCase())));

  const [contact, admins] = await Promise.all([getSiteContact(), prisma.adminUser.findMany({ select: { name: true, email: true } })]);
  const cfg = loadMailConfig();
  const counsellorName = (email: string | null) => (email ? admins.find((a) => a.email.toLowerCase() === email.toLowerCase())?.name?.trim() || null : null);

  const queued: string[] = [];
  const preview: { to: string; step: string; subject: string }[] = [];
  let duplicates = 0;
  let skippedJoined = 0;
  for (const l of due) {
    if (queued.length + preview.length >= MAX_PER_RUN) break;
    const step = dueStep(l.createdAt, now)!;
    if (hasJoined(l)) {
      skippedJoined++;
      continue;
    }
    const liveOffer = l.offerCode && l.offerPercent && !offerExpired(l.offerExpiresAt, now) ? { percent: l.offerPercent, code: l.offerCode, validUntil: l.offerExpiresAt } : null;
    const mail = T.leadFollowUp({
      stepId: step.id,
      firstName: firstName(l.fullName),
      academyName: contact.academyName,
      phone: contact.phone,
      siteUrl: cfg.siteUrl,
      courseTitle: l.courseTitle,
      courseSlug: l.courseSlug,
      exam: l.targetExam,
      counsellorName: counsellorName(l.assignedTo),
      offer: liveOffer,
      unsubscribeUrl: unsubscribeUrl(cfg.siteUrl, l.id),
    });
    if (dryRun) {
      preview.push({ to: l.email!, step: step.id, subject: mail.subject });
      continue;
    }
    const result = await mailQueue.enqueue({ template: `lead_followup_${step.id}`, to: l.email!, mail, dedupeKey: stepDedupeKey(l.id, step.id) });
    if (result === 'queued') queued.push(l.id);
    else if (result === 'duplicate') duplicates++;
  }

  return NextResponse.json(dryRun ? { dryRun: true, wouldSend: preview.length, skippedJoined, preview } : { sent: queued.length, alreadySent: duplicates, skippedJoined });
}

export const GET = run;
export const POST = run;
