import { prisma } from '@/lib/prisma';
import { loadMailConfig } from './config';
import { createMailQueue } from './queue';
import { prismaMailStore } from './prismaStore';
import * as T from './templates';

/**
 * The emails the website sends, in one place. Every function here:
 *  - never throws and never waits for the mail server: a problem is logged, and the lead, ticket,
 *    order or payment the student just made is not affected;
 *  - for admin alerts, respects the four switches in Admin > Settings > Notifications.
 */
export const mailQueue = createMailQueue(prismaMailStore);

async function safely(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.error(`[mail] ${name} failed: ${(err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 200)}`);
  }
}

type AdminSwitch = 'newEnrollments' | 'newLeads' | 'openTickets' | 'pendingOrders';

async function adminSwitchOn(which: AdminSwitch): Promise<boolean> {
  const prefs = await prisma.notificationPreference.findUnique({ where: { id: 'default' } });
  return prefs ? prefs[which] : true; // no row yet = everything on
}

async function toAdmins(which: AdminSwitch, template: string, key: string, mail: T.RenderedMail): Promise<void> {
  if (!(await adminSwitchOn(which))) return;
  for (const to of loadMailConfig().adminTo) {
    await mailQueue.enqueue({ template, to, mail, dedupeKey: `${template}:${key}:${to}`, admin: true });
  }
}

/** One confirmation per address per hour: stops the public forms being used to flood someone else. */
const hourBucket = () => new Date().toISOString().slice(0, 13);
const publicConfirmKey = (email: string) => `public_confirm:${email.trim().toLowerCase()}:${hourBucket()}`;

/** A new lead as the alert emails need it. The fields after `source` are optional, so a prisma Lead row fits as it is. */
type LeadAlert = {
  id: string;
  fullName: string;
  phone: string;
  email?: string | null;
  targetExam?: string | null;
  mode?: string | null;
  center?: string | null;
  message?: string | null;
  source: string;
  courseTitle?: string | null;
  assignedTo?: string | null;
  consentChannels?: string[];
  offerCode?: string | null;
  offerExpiresAt?: Date | string | null;
};

export function notifyNewLead(lead: LeadAlert, refId: string): Promise<void> {
  return safely('new lead', async () => {
    const cfg = loadMailConfig();
    await toAdmins('newLeads', 'admin_new_lead', lead.id, T.adminNewLead({ ...lead, refId }, cfg.siteUrl));
    if (lead.email) {
      await mailQueue.enqueue({ template: 'lead_confirmation', to: lead.email, mail: T.leadConfirmation({ fullName: lead.fullName, refId }), dedupeKey: publicConfirmKey(lead.email) });
    }
  });
}

/** The counsellor a new lead was assigned to (by course) gets their own email. Someone who already gets every alert is not emailed twice. */
export function notifyLeadAssigned(to: string, lead: LeadAlert, refId: string): Promise<void> {
  return safely('lead assigned', async () => {
    const cfg = loadMailConfig();
    if (cfg.adminTo.includes(to.toLowerCase())) return;
    const mail = T.adminNewLead({ ...lead, refId }, cfg.siteUrl, { assignedToYou: true });
    await mailQueue.enqueue({ template: 'lead_assigned', to, mail, dedupeKey: `lead_assigned:${lead.id}:${to.toLowerCase()}`, admin: true });
  });
}

export function notifyNewTicket(t: { id: string; ticketNumber: string; studentName: string; phone: string; email?: string | null; category: string; urgency: string; description: string }): Promise<void> {
  return safely('new ticket', async () => {
    const cfg = loadMailConfig();
    await toAdmins('openTickets', 'admin_new_ticket', t.id, T.adminNewTicket(t, cfg.siteUrl));
    if (t.email) {
      await mailQueue.enqueue({ template: 'ticket_created', to: t.email, mail: T.ticketCreated({ studentName: t.studentName, ticketNumber: t.ticketNumber }), dedupeKey: publicConfirmKey(t.email) });
    }
  });
}

/** Faculty answered a ticket. Goes to the email on the ticket, or the student's account email. */
export function notifyTicketReply(t: { id: string; ticketNumber: string; studentName: string; email?: string | null; userId?: string | null }, reply: string, repliedAt: Date): Promise<void> {
  return safely('ticket reply', async () => {
    let to = t.email ?? null;
    if (!to && t.userId) to = (await prisma.user.findUnique({ where: { id: t.userId }, select: { email: true } }))?.email ?? null;
    if (!to) return;
    await mailQueue.enqueue({ template: 'ticket_reply', to, mail: T.ticketReply({ studentName: t.studentName, ticketNumber: t.ticketNumber, reply }), dedupeKey: `ticket_reply:${t.id}:${repliedAt.getTime()}` });
  });
}

interface OrderRow { id: string; orderNumber: string; fullName: string; mobile: string; email: string; grandTotal: number; paymentMethod: string; paymentStatus: string; city: string; state: string; items: unknown }

function orderData(o: OrderRow): T.OrderData {
  const items = Array.isArray(o.items) ? (o.items as { title?: unknown; format?: unknown; quantity?: unknown }[]) : [];
  const itemsText = items.map((i) => `${T.oneLine(i.title, 60)} (${T.oneLine(i.format, 30)}) x${Number(i.quantity) || 1}`).join('\n');
  return { orderNumber: o.orderNumber, fullName: o.fullName, mobile: o.mobile, email: o.email, grandTotal: o.grandTotal, paymentMethod: o.paymentMethod, paymentStatus: o.paymentStatus, itemsText, city: o.city, state: o.state };
}

/** Cash on delivery: when the order is placed. Online: when the payment is confirmed. */
export function notifyOrder(o: OrderRow): Promise<void> {
  return safely('order', async () => {
    const cfg = loadMailConfig();
    const d = orderData(o);
    await toAdmins('pendingOrders', 'admin_new_order', o.id, T.adminNewOrder(d, cfg.siteUrl));
    await mailQueue.enqueue({ template: 'order_confirmation', to: o.email, mail: T.orderConfirmation(d), dedupeKey: `order_confirm:${o.id}` });
  });
}

export function notifyEnrollmentPaid(p: { paymentId: string; userId: string; courseId: string; amountPaise: number }): Promise<void> {
  return safely('enrollment', async () => {
    const cfg = loadMailConfig();
    const [user, course] = await Promise.all([
      prisma.user.findUnique({ where: { id: p.userId }, select: { name: true, phone: true, email: true } }),
      prisma.course.findUnique({ where: { id: p.courseId }, select: { title: true } }),
    ]);
    if (!user || !course) return;
    const amountRupees = Math.round(p.amountPaise / 100);
    const name = user.name?.trim() || 'Student';
    await toAdmins('newEnrollments', 'admin_new_enrollment', p.paymentId, T.adminNewEnrollment({ studentName: name, phone: user.phone, email: user.email, courseTitle: course.title, amountRupees, paymentType: 'PAID' }, cfg.siteUrl));
    if (user.email) {
      await mailQueue.enqueue({ template: 'enrollment_receipt', to: user.email, mail: T.enrollmentReceipt({ studentName: name, courseTitle: course.title, amountRupees }, cfg.siteUrl), dedupeKey: `enroll_receipt:${p.paymentId}` });
    }
  });
}
