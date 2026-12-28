import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { leadIdFromToken } from '@/lib/unsubscribe';
import { clientIp } from '@/lib/assistant/http';
import { takeToken } from '@/lib/assistant/limits';

const bodySchema = z.object({ token: z.string().min(10).max(200) });

/** Stops the follow-up emails for the lead whose link this is. It is a button press (POST), so a mail program that opens links to scan them does not unsubscribe anyone. */
export async function POST(req: NextRequest) {
  if (!takeToken(`unsub:${clientIp(req)}`, 20, 60 * 60 * 1000).ok) return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  const leadId = parsed.success ? leadIdFromToken(parsed.data.token) : null;
  if (!leadId) return NextResponse.json({ error: 'This link is not valid' }, { status: 400 });
  try {
    await prisma.lead.updateMany({ where: { id: leadId, emailOptOutAt: null }, data: { emailOptOutAt: new Date() } });
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error(`[unsubscribe] failed: ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json({ error: 'We could not do that just now. Please reply to the email and we will stop it.' }, { status: 503 });
  }
}
