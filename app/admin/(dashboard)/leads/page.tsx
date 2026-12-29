import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import LeadsTable from './LeadsTable';
import { getCurrentAdmin } from '@/lib/adminSession';
import { counsellorLeadFilter } from '@/lib/adminAccess';
import { PageHeader } from '../_components/AdminUI';

export default async function AdminLeadsPage() {
  const current = await getCurrentAdmin();
  const counsellor = current?.role === 'counsellor';
  const [leads, admins] = await Promise.all([
    prisma.lead.findMany({ where: counsellor && current ? counsellorLeadFilter(current.email) : {}, orderBy: { createdAt: 'desc' } }),
    prisma.adminUser.findMany({ select: { name: true, email: true, role: true }, orderBy: { createdAt: 'asc' } }),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leads Inbox"
        subtitle={`${leads.length} total`}
        action={
          counsellor ? undefined : (
            <div className="flex gap-2">
              <Link href="/admin/leads/insights" className="rounded-xl border border-[#F3DCDD] bg-white px-3.5 py-2 text-xs font-bold text-[#1F1A1C]">
                Insights
              </Link>
              <Link href="/admin/leads/routing" className="rounded-xl border border-[#F3DCDD] bg-white px-3.5 py-2 text-xs font-bold text-[#1F1A1C]">
                Counsellor routing
              </Link>
            </div>
          )
        }
      />
      <LeadsTable
        admins={admins.map((a) => ({ value: a.email.toLowerCase(), label: a.name?.trim() || a.email, role: a.role }))}
        leads={leads.map((l) => ({
          id: l.id,
          fullName: l.fullName,
          phone: l.phone,
          email: l.email,
          targetExam: l.targetExam,
          mode: l.mode,
          message: l.message,
          source: l.source,
          status: l.status,
          assignedTo: l.assignedTo,
          nextFollowUpAt: l.nextFollowUpAt ? l.nextFollowUpAt.toISOString().slice(0, 10) : null,
          consentChannels: l.consentChannels,
          offerCode: l.offerCode,
          offerPercent: l.offerPercent,
          offerExpiresAt: l.offerExpiresAt ? l.offerExpiresAt.toISOString() : null,
          courseTitle: l.courseTitle,
          emailOptOut: l.emailOptOutAt !== null,
          hasChat: l.conversationId !== null,
          aiInterest: l.aiInterest,
          createdAt: l.createdAt.toISOString(),
        }))}
      />
    </div>
  );
}
