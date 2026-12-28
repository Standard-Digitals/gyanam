import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import LeadsTable from './LeadsTable';
import { PageHeader } from '../_components/AdminUI';

export default async function AdminLeadsPage() {
  const [leads, admins] = await Promise.all([
    prisma.lead.findMany({ orderBy: { createdAt: 'desc' } }),
    prisma.adminUser.findMany({ select: { name: true, email: true, role: true }, orderBy: { createdAt: 'asc' } }),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leads Inbox"
        subtitle={`${leads.length} total`}
        action={
          <Link href="/admin/leads/routing" className="rounded-xl border border-[#F3DCDD] bg-white px-3.5 py-2 text-xs font-bold text-[#1F1A1C]">
            Counsellor routing
          </Link>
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
          createdAt: l.createdAt.toISOString(),
        }))}
      />
    </div>
  );
}
