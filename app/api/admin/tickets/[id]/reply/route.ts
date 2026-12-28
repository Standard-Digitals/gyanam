import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { notifyTicketReply } from '@/lib/mail/notify';
import { questionFromTicketDescription, saveKnowledgeEntry } from '@/lib/ai/knowledge';

const bodySchema = z.object({
  reply: z.string().trim().min(1, 'Write a reply first').max(4000, 'Reply is too long'),
  addToKnowledge: z.boolean().optional(),
});

/** A faculty member answers a doubt ticket. The reply is saved on the ticket and — when the ticket
 * came from the AI Mentor chat (so it knows which student) — delivered straight into that
 * student's chat as a "faculty" message. Admin-only: /api/admin/* is behind the admin session
 * check in middleware.ts. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
  }
  const { reply, addToKnowledge } = parsed.data;

  const ticket = await prisma.supportTicket.findUnique({ where: { id } });
  if (!ticket) return NextResponse.json({ error: 'Ticket not found' }, { status: 404 });

  const updated = await prisma.supportTicket.update({
    where: { id },
    data: { facultyReply: reply, repliedAt: new Date(), status: 'RESOLVED', addToKnowledge: !!addToKnowledge },
  });

  // 'Add to the mentor's knowledge': the human-approved answer becomes reusable (found again by
  // meaning), minus anything that identifies this student. Unticking on a later reply switches the
  // saved entry off. Never allowed to fail the reply itself — the student still gets their answer.
  let learned = false;
  try {
    if (addToKnowledge) {
      await saveKnowledgeEntry({
        question: questionFromTicketDescription(ticket.description),
        answer: reply,
        subject: ticket.subject,
        kind: ticket.category.startsWith('Decision') ? 'decision' : 'doubt',
        sourceTicketId: ticket.id,
      });
      learned = true;
    } else {
      await prisma.knowledgeEntry.updateMany({ where: { sourceTicketId: ticket.id }, data: { active: false } });
    }
  } catch (err) {
    console.error('[mentor-ai] could not save the reply to the knowledge base: ' + (err instanceof Error ? err.message : String(err)));
  }

  let delivered = false;
  if (ticket.userId) {
    const student = await prisma.user.findUnique({ where: { id: ticket.userId }, select: { id: true } });
    if (student) {
      // The ticket number rides on the first line; the chat widget shows it as the card's label.
      await prisma.aiMentorMessage.create({
        data: { userId: student.id, role: 'assistant', kind: 'faculty', content: `[${ticket.ticketNumber}]\n${reply}` },
      });
      // And into their chat with the new study mentor, if they have one (best effort: the reply is already saved and emailed).
      try {
        const convo = await prisma.assistantConversation.findFirst({ where: { userId: student.id, mode: 'student' }, orderBy: { lastActiveAt: 'desc' }, select: { id: true } });
        if (convo) await prisma.assistantMessage.create({ data: { conversationId: convo.id, role: 'assistant', content: `[${ticket.ticketNumber}]\n${reply}` } });
      } catch (err) {
        console.error('[student-mentor] could not deliver the faculty reply to the new chat: ' + (err instanceof Error ? err.message : String(err)));
      }
      delivered = true;
    }
  }

  // Email the reply too (to the email on the ticket, else the student's account email).
  await notifyTicketReply(ticket, reply, updated.repliedAt ?? new Date());

  return NextResponse.json({
    success: true,
    delivered,
    learned,
    ticket: {
      id: updated.id,
      status: updated.status,
      facultyReply: updated.facultyReply,
      repliedAt: updated.repliedAt?.toISOString() ?? null,
      addToKnowledge: updated.addToKnowledge,
    },
  });
}
