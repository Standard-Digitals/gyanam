import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { mailQueue } from '@/lib/mail/notify';

/**
 * Sends emails that are waiting (retries) and deletes old log rows. Meant to be called once a
 * minute by the server's cron (see docs/email-setup.md). Protected by CRON_SECRET:
 *   curl -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3000/api/cron/mail
 */
function authorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const given = req.headers.get('authorization') ?? '';
  const want = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function run(req: NextRequest) {
  if (!process.env.CRON_SECRET || process.env.CRON_SECRET.length < 16) {
    return NextResponse.json({ error: 'CRON_SECRET is not set (at least 16 characters)' }, { status: 503 });
  }
  if (!authorised(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const result = await mailQueue.processQueue(50);
  const purged = await mailQueue.purge();
  return NextResponse.json({ ...result, purged });
}

export const GET = run;
export const POST = run;
