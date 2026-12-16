import { prisma } from '@/lib/prisma';
import KnowledgeManager from './KnowledgeManager';
import { PageHeader } from '../_components/AdminUI';

export default async function AdminKnowledgePage() {
  const entries = await prisma.knowledgeEntry.findMany({ orderBy: { createdAt: 'desc' } });
  return (
    <div className="space-y-6">
      <PageHeader
        title="Mentor Knowledge"
        subtitle={`${entries.filter((e) => e.active).length} active · answers Gyanmitra can reuse. Added automatically when you tick “Add to the mentor’s knowledge” on a ticket, or type one below.`}
      />
      <KnowledgeManager
        entries={entries.map((e) => ({
          id: e.id,
          question: e.question,
          answer: e.answer,
          subject: e.subject,
          kind: e.kind,
          active: e.active,
          useCount: e.useCount,
          fromTicket: !!e.sourceTicketId,
          createdAt: e.createdAt.toISOString(),
        }))}
      />
    </div>
  );
}
