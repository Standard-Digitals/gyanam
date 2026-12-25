import { prisma } from '@/lib/prisma';
import type { MailRow, MailStore } from './queue';

/** The MailStore backed by the MessageLog table. */
export const prismaMailStore: MailStore = {
  async create(data) {
    await prisma.messageLog.create({ data });
  },

  countAdminSince(since) {
    return prisma.messageLog.count({ where: { template: { startsWith: 'admin_' }, createdAt: { gte: since }, status: { not: 'SKIPPED' } } });
  },

  async unlockStuck(before) {
    await prisma.messageLog.updateMany({ where: { status: 'SENDING', lockedAt: { lt: before } }, data: { status: 'QUEUED', lockedAt: null } });
  },

  async findDue(now, limit) {
    const rows = await prisma.messageLog.findMany({ where: { status: 'QUEUED', nextAttemptAt: { lte: now } }, orderBy: { createdAt: 'asc' }, take: limit, select: { id: true } });
    return rows.map((r) => r.id);
  },

  async claim(id, now): Promise<MailRow | null> {
    // One atomic update: only the worker that flips QUEUED to SENDING gets the row.
    const moved = await prisma.messageLog.updateMany({ where: { id, status: 'QUEUED' }, data: { status: 'SENDING', lockedAt: now, attempts: { increment: 1 } } });
    if (moved.count !== 1) return null;
    return prisma.messageLog.findUnique({ where: { id }, select: { id: true, template: true, toAddress: true, subject: true, bodyHtml: true, bodyText: true, status: true, attempts: true, dedupeKey: true } });
  },

  async markSent(id, providerId, now) {
    await prisma.messageLog.update({ where: { id }, data: { status: 'SENT', sentAt: now, lockedAt: null, providerId, lastError: null } });
  },

  async markRetry(id, nextAttemptAt, error) {
    await prisma.messageLog.update({ where: { id }, data: { status: 'QUEUED', lockedAt: null, nextAttemptAt, lastError: error } });
  },

  async markFailed(id, error) {
    await prisma.messageLog.update({ where: { id }, data: { status: 'FAILED', lockedAt: null, lastError: error } });
  },

  async purgeOld(before) {
    const r = await prisma.messageLog.deleteMany({ where: { createdAt: { lt: before }, status: { in: ['SENT', 'SKIPPED'] } } });
    return r.count;
  },
};
