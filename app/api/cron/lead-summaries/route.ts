import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/prisma';
import { hasAnthropicKey } from '@/lib/assistant/http';
import { summariseLead } from '@/lib/assistant/leadSummary';
import { needsSummary } from '@/lib/leadChat';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Writes the counsellor's note for leads whose chat has gone quiet (30 minutes) and has new messages since the last note.
 * Called every 30 minutes by the server's cron, protected by CRON_SECRET. ?dryRun=1 lists what it would do. At most 15 a run.
 */
function authorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const a = Buffer.from(req.headers.get('authorization') ?? '');
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

const MAX_PER_RUN = 15;

async function run(req: NextRequest) {
  if (!process.env.CRON_SECRET || process.env.CRON_SECRET.length < 16) return NextResponse.json({ error: 'CRON_SECRET is not set (at least 16 characters)' }, { status: 503 });
  if (!authorised(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!hasAnthropicKey()) return NextResponse.json({ error: 'ANTHROPIC_API_KEY is not set' }, { status: 503 });
  const dryRun = req.nextUrl.searchParams.get('dryRun') === '1';
  const now = new Date();

  const leads = await prisma.lead.findMany({
    where: { conversationId: { not: null }, createdAt: { gt: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000) } },
    orderBy: { createdAt: 'desc' },
    take: 300,
    select: { id: true, conversationId: true, aiSummaryAt: true },
  });
  const due: string[] = [];
  for (const l of leads) {
    if (due.length >= MAX_PER_RUN) break;
    const convo = await prisma.assistantConversation.findUnique({ where: { id: l.conversationId as string }, select: { visitorId: true } });
    if (!convo) continue;
    const latest = await prisma.assistantConversation.findFirst({ where: { visitorId: convo.visitorId, mode: 'visitor' }, orderBy: { lastActiveAt: 'desc' }, select: { lastActiveAt: true } });
    if (!latest) continue;
    const userMessages = await prisma.assistantMessage.count({ where: { conversationId: l.conversationId as string, role: 'user' } });
    if (needsSummary({ summaryAt: l.aiSummaryAt, lastActiveAt: latest.lastActiveAt, now, userMessages })) due.push(l.id);
  }
  if (dryRun) return NextResponse.json({ dryRun: true, due: due.length });

  let written = 0;
  for (const id of due) {
    try {
      if (await summariseLead(id)) written++;
    } catch (err) {
      console.error(`[assistant] summary failed for a lead: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return NextResponse.json({ checked: leads.length, due: due.length, written });
}

export const GET = run;
export const POST = run;
