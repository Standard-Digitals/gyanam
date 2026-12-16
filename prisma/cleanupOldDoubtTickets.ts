import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import { prisma } from '../lib/prisma';

/**
 * One-off cleanup of the old AI Mentor doubt tickets: the ones raised before tickets were linked
 * to a student account (userId is null), so a faculty reply can never reach their chat — mostly
 * noise from the earlier bot that ticketed every unmatched message ("yes", "courses do"...).
 *
 *   npx tsx prisma/cleanupOldDoubtTickets.ts            list what would be affected (changes nothing)
 *   npx tsx prisma/cleanupOldDoubtTickets.ts --close    mark them CLOSED (reversible)
 *   npx tsx prisma/cleanupOldDoubtTickets.ts --delete   save a CSV backup, then delete them (permanent)
 *
 * Only touches tickets that are category "Doubt (AI Mentor)", have no userId, have no faculty
 * reply, and are still OPEN — never a ticket a faculty member has already answered, never one from
 * the public support form, never one linked to a student.
 */

const where = {
  category: 'Doubt (AI Mentor)',
  userId: null,
  facultyReply: null,
  status: 'OPEN',
};

const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;

async function main() {
  const mode = process.argv.includes('--delete') ? 'delete' : process.argv.includes('--close') ? 'close' : 'list';

  const tickets = await prisma.supportTicket.findMany({ where, orderBy: { createdAt: 'desc' } });
  console.log(`${tickets.length} old unlinked AI Mentor doubt ticket(s) match.\n`);
  for (const t of tickets) {
    console.log(`${t.ticketNumber}  ${t.createdAt.toISOString().slice(0, 10)}  ${t.phone}  "${t.description.slice(0, 70).replace(/\s+/g, ' ')}"`);
  }

  if (mode === 'list' || tickets.length === 0) {
    if (mode === 'list') console.log('\nNothing changed. Re-run with --close (reversible) or --delete (permanent, saves a CSV backup first).');
    return;
  }

  if (mode === 'close') {
    const result = await prisma.supportTicket.updateMany({ where, data: { status: 'CLOSED' } });
    console.log(`\nMarked ${result.count} ticket(s) CLOSED.`);
    return;
  }

  const backup = `old-doubt-tickets-backup-${new Date().toISOString().slice(0, 10)}.csv`;
  const header = ['ticketNumber', 'createdAt', 'studentName', 'phone', 'email', 'description'];
  const rows = tickets.map((t) => [t.ticketNumber, t.createdAt.toISOString(), t.studentName, t.phone, t.email, t.description].map(csvCell).join(','));
  writeFileSync(backup, [header.join(','), ...rows].join('\n'), 'utf8');
  console.log(`\nBackup written to ${backup} (${tickets.length} rows).`);

  const result = await prisma.supportTicket.deleteMany({ where });
  console.log(`Deleted ${result.count} ticket(s).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
