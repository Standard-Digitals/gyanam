import { prisma } from '@/lib/prisma';
import TicketsTable from './TicketsTable';
import { PageHeader } from '../_components/AdminUI';

export default async function AdminTicketsPage() {
  const tickets = await prisma.supportTicket.findMany({ orderBy: { createdAt: 'desc' } });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Support Tickets"
        subtitle={(() => {
          const awaiting = tickets.filter((t) => (t.category.startsWith('Doubt') || t.category.startsWith('Decision')) && !t.facultyReply && t.status === 'OPEN').length;
          return `${tickets.length} total${awaiting > 0 ? ` · ${awaiting} student doubt${awaiting === 1 ? '' : 's'} awaiting a reply` : ''}`;
        })()}
      />
      <TicketsTable
        tickets={tickets.map((t) => ({
          id: t.id,
          ticketNumber: t.ticketNumber,
          studentName: t.studentName,
          phone: t.phone,
          category: t.category,
          urgency: t.urgency,
          description: t.description,
          status: t.status,
          userId: t.userId,
          subject: t.subject,
          facultyReply: t.facultyReply,
          repliedAt: t.repliedAt ? t.repliedAt.toISOString() : null,
          addToKnowledge: t.addToKnowledge,
          createdAt: t.createdAt.toISOString(),
        }))}
      />
    </div>
  );
}
