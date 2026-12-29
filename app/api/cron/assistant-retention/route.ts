import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/prisma';
import { retentionCutoff } from '@/lib/leadChat';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Website chats are kept for 90 days, then deleted (the counsellor's note on the lead stays). Student study-mentor chats are not touched.
 * Called once a day by the server's cron, protected by CRON_SECRET. ?dryRun=1 only counts.
 */
function authorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const a = Buffer.from(req.headers.get('authorization') ?? '');
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function run(req: NextRequest) {
  if (!process.env.CRON_SECRET || process.env.CRON_SECRET.length < 16) return NextResponse.json({ error: 'CRON_SECRET is not set (at least 16 characters)' }, { status: 503 });
  if (!authorised(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const dryRun = req.nextUrl.searchParams.get('dryRun') === '1';
  const cutoff = retentionCutoff(new Date());

  const old = await prisma.assistantConversation.findMany({ where: { mode: 'visitor', lastActiveAt: { lt: cutoff } }, select: { id: true }, take: 2000 });
  const ids = old.map((c) => c.id);
  if (dryRun || ids.length === 0) return NextResponse.json({ dryRun, conversations: ids.length });
  const messages = await prisma.assistantMessage.deleteMany({ where: { conversationId: { in: ids } } });
  const conversations = await prisma.assistantConversation.deleteMany({ where: { id: { in: ids } } });
  return NextResponse.json({ conversations: conversations.count, messages: messages.count });
}

export const GET = run;
export const POST = run;
