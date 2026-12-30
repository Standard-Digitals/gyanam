import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { PageHeader } from '../_components/AdminUI';
import { summarizeUsage } from '@/lib/assistantUsage';

export const dynamic = 'force-dynamic';

const DAY_MS = 24 * 60 * 60 * 1000;
const PERIODS = [7, 14, 30];
/** The most rows read for one page: enough for a busy month, and it keeps the page quick. */
const MAX_ROWS = 40000;

const usd = (n: number) => `$${n.toFixed(n < 1 ? 3 : 2)}`;
const rupees = (n: number) => `₹${Math.round(n * 85).toLocaleString('en-IN')}`;
const pct = (n: number) => `${Math.round(n * 100)}%`;

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-[#F3DCDD] bg-white p-4 shadow-sm">
      <p className="text-[11px] font-bold uppercase tracking-wide text-[#888888]">{label}</p>
      <p className="mt-1 font-heading text-3xl font-black text-[#1F1A1C]">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-[#888888]">{sub}</p>}
    </div>
  );
}

export default async function AssistantUsagePage({ searchParams }: { searchParams: Promise<{ days?: string | string[] }> }) {
  const raw = Number((await searchParams).days);
  const days = PERIODS.includes(raw) ? raw : 14;
  const now = new Date();
  const since = new Date(now.getTime() - days * DAY_MS);

  const rows = await prisma.assistantMessage.findMany({
    where: { role: 'assistant', createdAt: { gte: since } },
    orderBy: { createdAt: 'desc' },
    take: MAX_ROWS,
    select: { source: true, model: true, inputTokens: true, outputTokens: true, cacheReadTokens: true, cacheWriteTokens: true, createdAt: true },
  });
  const s = summarizeUsage(rows, now, Math.min(days, 14));
  const maxDay = Math.max(1, ...s.days.map((d) => d.free + d.paid));

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Usage"
        subtitle={`Every answer of the website assistant and the student mentor, by how it was made. Last ${days} days.`}
        action={
          <div className="flex gap-2">
            {PERIODS.map((p) => (
              <Link key={p} href={`/admin/assistant-usage?days=${p}`} className={`rounded-xl border px-3.5 py-2 text-xs font-bold ${p === days ? 'border-[#C12223] bg-[#FDEAE9] text-[#C12223]' : 'border-[#F3DCDD] bg-white text-[#1F1A1C]'}`}>
                {p} days
              </Link>
            ))}
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Answers" value={s.total.toLocaleString('en-IN')} sub={rows.length >= MAX_ROWS ? 'the newest ' + MAX_ROWS.toLocaleString('en-IN') + ' only' : undefined} />
        <Stat label="Answered with no AI" value={pct(s.freeShare)} sub={`${s.freeCount.toLocaleString('en-IN')} answers`} />
        <Stat label="Spent (estimate)" value={usd(s.spentUsd)} sub={rupees(s.spentUsd)} />
        <Stat label="Saved (estimate)" value={usd(s.savedUsd)} sub={`${rupees(s.savedUsd)} · at ${usd(s.mainAvgUsd)} for an average main-model answer`} />
      </div>

      <div className="overflow-x-auto rounded-2xl border border-[#F3DCDD] bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#F3DCDD] text-left text-[11px] font-bold uppercase tracking-wide text-[#888888]">
              <th className="px-4 py-3">How the answer was made</th>
              <th className="px-4 py-3">Answers</th>
              <th className="px-4 py-3">Share</th>
              <th className="px-4 py-3">Cost (estimate)</th>
            </tr>
          </thead>
          <tbody>
            {s.bySource.map((r) => (
              <tr key={r.source} className="border-b border-[#F3DCDD] last:border-0">
                <td className="px-4 py-3 font-semibold text-[#1F1A1C]">{r.label}</td>
                <td className="px-4 py-3 text-[#555555]">{r.count.toLocaleString('en-IN')}</td>
                <td className="px-4 py-3 text-[#555555]">{pct(r.share)}</td>
                <td className="px-4 py-3 text-[#555555]">{usd(r.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded-2xl border border-[#F3DCDD] bg-white p-4 shadow-sm">
        <p className="mb-3 text-sm font-bold text-[#1F1A1C]">Answers a day</p>
        <div className="space-y-2">
          {s.days.map((d) => (
            <div key={d.day} className="flex items-center gap-3 text-xs">
              <span className="w-20 shrink-0 text-[#888888]">{d.day.slice(5)}</span>
              <div className="flex h-3 flex-1 overflow-hidden rounded-full bg-[#F3EBEA]">
                <div className="h-3 bg-[#127A52]" style={{ width: `${(d.free * 100) / maxDay}%` }} title={`${d.free} with no AI`} />
                <div className="h-3 bg-[#C12223]" style={{ width: `${(d.paid * 100) / maxDay}%` }} title={`${d.paid} with AI`} />
              </div>
              <span className="w-24 shrink-0 text-right text-[#555555]">{d.free} free · {d.paid} AI</span>
            </div>
          ))}
        </div>
      </div>

      <p className="text-xs text-[#888888]">
        Costs use the list prices kept in the code, at ₹85 to the dollar, so they are estimates and not a bill. "Saved" is what the answers made with no AI would have cost at the average price of a main-model answer in this period. An answer with no source recorded was written before this page existed and counts as a main-model answer.
      </p>
    </div>
  );
}
