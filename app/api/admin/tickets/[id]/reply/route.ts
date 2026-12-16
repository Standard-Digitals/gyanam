import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';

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

  let delivered = false;
  if (ticket.userId) {
    const student = await prisma.user.findUnique({ where: { id: ticket.userId }, select: { id: true } });
    if (student) {
      // The ticket number rides on the first line; the chat widget shows it as the card's label.
      await prisma.aiMentorMessage.create({
        data: { userId: student.id, role: 'assistant', kind: 'faculty', content: `[${ticket.ticketNumber}]\n${reply}` },
      });
      delivered = true;
    }
  }

  return NextResponse.json({
    success: true,
    delivered,
    ticket: {
      id: updated.id,
      status: updated.status,
      facultyReply: updated.facultyReply,
      repliedAt: updated.repliedAt?.toISOString() ?? null,
      addToKnowledge: updated.addToKnowledge,
    },
  });
}
