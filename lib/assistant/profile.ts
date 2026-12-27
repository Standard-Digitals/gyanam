import { prisma } from '@/lib/prisma';
import { isNewVisit } from '@/lib/assistant/capture';

/** The website visitor behind a cookie id: when they last came, and, once they chose to share it, who they are. */

export interface VisitorState {
  name: string | null;
  hasLead: boolean;
  /** They have been here before, on an earlier visit. */
  returning: boolean;
}

/** Called when the widget loads. Counts a new visit after a gap, and says whether this person has been here before. */
export async function touchVisitor(visitorId: string, now = new Date()): Promise<VisitorState> {
  const existing = await prisma.visitorProfile.findUnique({ where: { visitorId } });
  if (!existing) {
    await prisma.visitorProfile.create({ data: { visitorId, firstSeenAt: now, lastSeenAt: now } });
    return { name: null, hasLead: false, returning: false };
  }
  const newVisit = isNewVisit(existing.lastSeenAt, now);
  const updated = await prisma.visitorProfile.update({
    where: { visitorId },
    data: { lastSeenAt: now, ...(newVisit ? { visitCount: { increment: 1 } } : {}) },
  });
  return { name: updated.name, hasLead: Boolean(updated.leadId), returning: updated.visitCount > 1 };
}

export async function getVisitor(visitorId: string): Promise<VisitorState> {
  const p = await prisma.visitorProfile.findUnique({ where: { visitorId } });
  return { name: p?.name ?? null, hasLead: Boolean(p?.leadId), returning: (p?.visitCount ?? 1) > 1 };
}

/** Remember who this visitor is, because they handed over their details themselves. */
export async function rememberVisitor(visitorId: string, who: { name: string; phone: string; leadId: string }): Promise<void> {
  await prisma.visitorProfile.upsert({
    where: { visitorId },
    update: { name: who.name, phone: who.phone, leadId: who.leadId, lastSeenAt: new Date() },
    create: { visitorId, name: who.name, phone: who.phone, leadId: who.leadId },
  });
}
