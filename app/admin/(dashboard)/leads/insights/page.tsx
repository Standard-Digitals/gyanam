import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { PageHeader } from '../../_components/AdminUI';
import { PERIODS, percent, periodFrom, SOURCE_LABELS, summarizeLeads } from '@/lib/leadInsights';

const DAY_MS = 24 * 60 * 60 * 1000;

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-2xl border border-[#F3DCDD] bg-white p-4 shadow-sm">
      <p className="text-[11px] font-bold uppercase tracking-wide text-[#888888]">{label}</p>
      <p className="mt-1 font-heading text-3xl font-black text-[#1F1A1C]">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-[#888888]">{sub}</p>}
    </div>
  );
}

function Bars({ rows, tone = '#C12223' }: { rows: { label: string; count: number }[]; tone?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  if (rows.length === 0) return <p className="text-sm text-[#888888]">Nothing yet.</p>;
  return (
    <div className="space-y-2.5">
      {rows.map((r) => (
        <div key={r.label}>
          <div className="mb-1 flex justify-between text-xs">
            <span className="font-semibold text-[#1F1A1C]">{r.label}</span>
            <span className="text-[#888888]">{r.count}</span>
          </div>
          <div className="h-2 rounded-full bg-[#F3EBEA]">
            <div className="h-2 rounded-full" style={{ width: `${Math.max(3, (r.count * 100) / max)}%`, background: tone }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default async function LeadInsightsPage({ searchParams }: { searchParams: Promise<{ days?: string | string[] }> }) {
  const days = periodFrom((await searchParams).days);
  const now = new Date();
  const since = new Date(now.getTime() - days * DAY_MS);

  const [leads, admins, conversations, offersShown, offersTaken] = await Promise.all([
    prisma.lead.findMany({ where: { createdAt: { gte: since } }, select: { source: true, status: true, assignedTo: true, offerCode: true, nextFollowUpAt: true } }),
    prisma.adminUser.findMany({ select: { name: true, email: true } }),
    prisma.assistantConversation.count({ where: { createdAt: { gte: since }, messageCount: { gte: 2 } } }),
    prisma.chatOffer.count({ where: { createdAt: { gte: since } } }),
    prisma.chatOffer.count({ where: { createdAt: { gte: since }, claimedAt: { not: null } } }),
  ]);
  const s = summarizeLeads(leads, now);
  const nameOf = (email: string) => admins.find((a) => a.email.toLowerCase() === email)?.name?.trim() || email;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Lead insights"
        subtitle={`The last ${days} days`}
        action={
          <div className="flex gap-2">
            {PERIODS.map((d) => (
              <Link
                key={d}
                href={`/admin/leads/insights?days=${d}`}
                className={`rounded-xl border px-3.5 py-2 text-xs font-bold ${d === days ? 'border-[#C12223] bg-[#C12223] text-white' : 'border-[#F3DCDD] bg-white text-[#1F1A1C]'}`}
              >
                {d} days
              </Link>
            ))}
            <Link href="/admin/leads" className="rounded-xl border border-[#F3DCDD] bg-white px-3.5 py-2 text-xs font-bold text-[#1F1A1C]">
              Back to leads
            </Link>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Leads" value={s.total} />
        <Stat label="From the chat" value={s.chatLeads} sub={`${percent(s.chatLeads, s.total)}% of all`} />
        <Stat label="Took the offer" value={s.offersTaken} />
        <Stat label="Converted" value={s.converted} sub={`${s.conversionPercent}% of leads`} />
        <Stat label="Unassigned" value={s.unassigned} sub="nobody is looking after them" />
        <Stat label="Follow-ups due" value={s.dueFollowUps} sub="today or overdue" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-[#F3DCDD] bg-white p-5 shadow-sm">
          <h3 className="mb-4 font-heading text-base font-black text-[#1F1A1C]">Where leads come from</h3>
          <Bars rows={s.bySource.map((r) => ({ label: SOURCE_LABELS[r.key] ?? r.key, count: r.count }))} />
        </section>

        <section className="rounded-2xl border border-[#F3DCDD] bg-white p-5 shadow-sm">
          <h3 className="mb-4 font-heading text-base font-black text-[#1F1A1C]">Where they are now</h3>
          <Bars
            tone="#127A52"
            rows={[
              { label: 'New (nobody has called yet)', count: s.byStatus.NEW },
              { label: 'Contacted', count: s.byStatus.CONTACTED },
              { label: 'Converted', count: s.byStatus.CONVERTED },
              { label: 'Closed', count: s.byStatus.CLOSED },
            ]}
          />
        </section>

        <section className="rounded-2xl border border-[#F3DCDD] bg-white p-5 shadow-sm">
          <h3 className="mb-1 font-heading text-base font-black text-[#1F1A1C]">The website chat</h3>
          <p className="mb-4 text-xs text-[#888888]">Chats where the visitor sent at least one message.</p>
          <div className="space-y-3 text-sm">
            <div className="flex justify-between"><span>Visitors who chatted</span><span className="font-bold">{conversations}</span></div>
            <div className="flex justify-between"><span>Left their details</span><span className="font-bold">{s.chatLeads} ({percent(s.chatLeads, conversations)}%)</span></div>
            <div className="flex justify-between"><span>Were shown the 5% offer</span><span className="font-bold">{offersShown}</span></div>
            <div className="flex justify-between"><span>Took the offer in time</span><span className="font-bold">{offersTaken} ({percent(offersTaken, offersShown)}%)</span></div>
          </div>
        </section>

        <section className="rounded-2xl border border-[#F3DCDD] bg-white p-5 shadow-sm">
          <h3 className="mb-4 font-heading text-base font-black text-[#1F1A1C]">Each counsellor</h3>
          {s.byCounsellor.length === 0 ? (
            <p className="text-sm text-[#888888]">No lead is assigned to anyone yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-[#888888]">
                  <th className="pb-2">Counsellor</th>
                  <th className="pb-2">Leads</th>
                  <th className="pb-2">Contacted</th>
                  <th className="pb-2">Converted</th>
                </tr>
              </thead>
              <tbody>
                {s.byCounsellor.map((c) => (
                  <tr key={c.email} className="border-t border-[#F3DCDD]">
                    <td className="py-2 font-semibold text-[#1F1A1C]">{nameOf(c.email)}</td>
                    <td className="py-2">{c.assigned}</td>
                    <td className="py-2">{c.contacted}</td>
                    <td className="py-2">{c.converted}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}
