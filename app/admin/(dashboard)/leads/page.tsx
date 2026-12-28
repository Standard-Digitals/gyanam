import { prisma } from '@/lib/prisma';
import LeadsTable from './LeadsTable';
import { PageHeader } from '../_components/AdminUI';

export default async function AdminLeadsPage() {
  const [leads, admins] = await Promise.all([
    prisma.lead.findMany({ orderBy: { createdAt: 'desc' } }),
    prisma.adminUser.findMany({ select: { name: true, email: true }, orderBy: { createdAt: 'asc' } }),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader title="Leads Inbox" subtitle={`${leads.length} total`} />
      <LeadsTable
        admins={admins.map((a) => ({ value: a.email, label: a.name?.trim() || a.email }))}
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
          createdAt: l.createdAt.toISOString(),
        }))}
      />
    </div>
  );
}
