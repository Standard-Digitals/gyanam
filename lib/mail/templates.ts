/**
 * The emails. Every piece of text that came from a person (name, message, ticket text) goes
 * through esc() before it enters the HTML, so nobody can put markup or links into our emails.
 * Each template returns { subject, html, text }.
 */
import { formatIst } from '@/lib/assistant/capture';

export interface RenderedMail {
  subject: string;
  html: string;
  text: string;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]!);
}

/** One line only (for subjects): no line breaks, so a name cannot inject headers. */
export function oneLine(v: unknown, max = 80): string {
  const s = String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

export function trimTo(v: unknown, max: number): string {
  const s = String(v ?? '').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

const BRAND = 'GYANAM Academy';

function shell(title: string, bodyHtml: string, footerNote: string): string {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#FFF5F5;font-family:Arial,Helvetica,sans-serif;color:#1F1A1C;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#FFF5F5;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:10px;overflow:hidden;">
<tr><td style="background:#C12223;color:#ffffff;padding:16px 24px;font-size:18px;font-weight:bold;">${esc(BRAND)}</td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.55;">
<h2 style="margin:0 0 12px;font-size:18px;">${esc(title)}</h2>
${bodyHtml}
</td></tr>
<tr><td style="padding:14px 24px;background:#FFF5F5;color:#667085;font-size:12px;">${esc(footerNote)}</td></tr>
</table></td></tr></table></body></html>`;
}

function rows(pairs: [string, string | null | undefined][]): { html: string; text: string } {
  const use = pairs.filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '') as [string, string][];
  const html = `<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;margin:8px 0;">${use
    .map(([k, v]) => `<tr><td style="padding:6px 0;color:#667085;width:38%;vertical-align:top;">${esc(k)}</td><td style="padding:6px 0;vertical-align:top;white-space:pre-wrap;">${esc(v)}</td></tr>`)
    .join('')}</table>`;
  return { html, text: use.map(([k, v]) => `${k}: ${v}`).join('\n') };
}

const STUDENT_FOOTER = 'This is an automatic email from GYANAM Academy. You can reply to this email if you need help.';
const ADMIN_FOOTER = 'Admin alert from the GYANAM website. You can switch these alerts off in Admin > Settings > Notifications.';

// ---------------------------------------------------------------- admin alerts

export interface LeadData {
  fullName: string;
  phone: string;
  email?: string | null;
  targetExam?: string | null;
  mode?: string | null;
  center?: string | null;
  message?: string | null;
  source: string;
  refId: string;
  /** The course they were looking at in the chat. */
  courseTitle?: string | null;
  /** The counsellor the lead went to (an email). */
  assignedTo?: string | null;
  /** The ways the lead agreed to be contacted: call, whatsapp, sms, email. */
  consentChannels?: string[];
  offerCode?: string | null;
  offerExpiresAt?: Date | string | null;
}

const CHANNEL_LABELS: Record<string, string> = { call: 'Call', whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email' };

/**
 * The alert for a new lead. `assignedToYou` is the email to the counsellor it was assigned to: the same details, with that said
 * in the title and the subject. The ways the lead agreed to be contacted are in it, so a counsellor does not WhatsApp someone
 * who only asked for a call.
 */
export function adminNewLead(d: LeadData, siteUrl: string, opts: { assignedToYou?: boolean } = {}): RenderedMail {
  const agreed = d.consentChannels && d.consentChannels.length > 0 ? d.consentChannels.map((c) => CHANNEL_LABELS[c] ?? c).join(', ') : null;
  const code = d.offerCode ? `${d.offerCode}${d.offerExpiresAt ? ` (valid until ${formatIst(new Date(d.offerExpiresAt))})` : ''}` : null;
  const r = rows([
    ['Name', d.fullName],
    ['Phone', d.phone],
    ['Email', d.email],
    ['Course', d.courseTitle],
    ['Exam', d.targetExam],
    ['Mode', d.mode],
    ['Centre', d.center],
    ['Source', d.source],
    ['Assigned to', opts.assignedToYou ? 'You' : d.assignedTo],
    ['Agreed to be contacted by', agreed],
    ['5% offer code', code],
    ['Message', trimTo(d.message, 1000)],
    ['Reference', d.refId],
  ]);
  const link = `${siteUrl}/admin/leads`;
  const title = opts.assignedToYou ? 'Lead assigned to you' : 'New lead';
  return {
    subject: `${opts.assignedToYou ? 'Assigned to you' : 'New lead'}: ${oneLine(d.fullName, 50)} (${oneLine(d.source, 20)})`,
    html: shell(title, `${r.html}<p><a href="${esc(link)}" style="color:#C12223;">Open leads in admin</a></p>`, ADMIN_FOOTER),
    text: `${title}\n\n${r.text}\n\nOpen: ${link}`,
  };
}

export interface TicketData { ticketNumber: string; studentName: string; phone: string; email?: string | null; category: string; urgency: string; description: string }
export function adminNewTicket(d: TicketData, siteUrl: string): RenderedMail {
  const r = rows([['Ticket', d.ticketNumber], ['Student', d.studentName], ['Phone', d.phone], ['Email', d.email], ['Category', d.category], ['Urgency', d.urgency], ['Description', trimTo(d.description, 1500)]]);
  const link = `${siteUrl}/admin/tickets`;
  return {
    subject: `New ticket ${oneLine(d.ticketNumber, 20)} (${oneLine(d.urgency, 20)}): ${oneLine(d.category, 40)}`,
    html: shell('New support ticket', `${r.html}<p><a href="${esc(link)}" style="color:#C12223;">Open tickets in admin</a></p>`, ADMIN_FOOTER),
    text: `New support ticket\n\n${r.text}\n\nOpen: ${link}`,
  };
}

export interface OrderData { orderNumber: string; fullName: string; mobile: string; email: string; grandTotal: number; paymentMethod: string; paymentStatus: string; itemsText: string; city: string; state: string }
export function adminNewOrder(d: OrderData, siteUrl: string): RenderedMail {
  const r = rows([['Order', d.orderNumber], ['Customer', d.fullName], ['Phone', d.mobile], ['Email', d.email], ['Items', d.itemsText], ['Total', `Rs. ${d.grandTotal}`], ['Payment', `${d.paymentMethod} (${d.paymentStatus})`], ['Ship to', `${d.city}, ${d.state}`]]);
  const link = `${siteUrl}/admin/orders`;
  return {
    subject: `New order ${oneLine(d.orderNumber, 20)}: Rs. ${d.grandTotal}`,
    html: shell('New bookstore order', `${r.html}<p><a href="${esc(link)}" style="color:#C12223;">Open orders in admin</a></p>`, ADMIN_FOOTER),
    text: `New bookstore order\n\n${r.text}\n\nOpen: ${link}`,
  };
}

export interface EnrollmentData { studentName: string; phone: string; email?: string | null; courseTitle: string; amountRupees: number | null; paymentType: string }
export function adminNewEnrollment(d: EnrollmentData, siteUrl: string): RenderedMail {
  const r = rows([['Student', d.studentName], ['Phone', d.phone], ['Email', d.email], ['Course', d.courseTitle], ['Payment', d.paymentType], ['Amount', d.amountRupees === null ? null : `Rs. ${d.amountRupees}`]]);
  const link = `${siteUrl}/admin/enrollments`;
  return {
    subject: `New enrolment: ${oneLine(d.studentName, 40)} in ${oneLine(d.courseTitle, 50)}`,
    html: shell('New enrolment', `${r.html}<p><a href="${esc(link)}" style="color:#C12223;">Open enrolments in admin</a></p>`, ADMIN_FOOTER),
    text: `New enrolment\n\n${r.text}\n\nOpen: ${link}`,
  };
}

// ---------------------------------------------------------------- to students

export function leadConfirmation(d: { fullName: string; refId: string }): RenderedMail {
  const body = `<p>Hello ${esc(oneLine(d.fullName, 60))},</p><p>Thank you for contacting GYANAM Academy. We have received your request and our team will call you soon.</p><p>Your reference number is <strong>${esc(d.refId)}</strong>.</p>`;
  return {
    subject: `We received your request (${oneLine(d.refId, 20)})`,
    html: shell('Thank you for contacting us', body, STUDENT_FOOTER),
    text: `Hello ${oneLine(d.fullName, 60)},\n\nThank you for contacting GYANAM Academy. We have received your request and our team will call you soon.\n\nYour reference number is ${d.refId}.\n\n${STUDENT_FOOTER}`,
  };
}

export function ticketCreated(d: { studentName: string; ticketNumber: string }): RenderedMail {
  const body = `<p>Hello ${esc(oneLine(d.studentName, 60))},</p><p>We have received your support request. Your ticket number is <strong>${esc(d.ticketNumber)}</strong>. Please keep it for reference.</p><p>Our team will reply as soon as possible.</p>`;
  return {
    subject: `Your support ticket ${oneLine(d.ticketNumber, 20)}`,
    html: shell('We received your ticket', body, STUDENT_FOOTER),
    text: `Hello ${oneLine(d.studentName, 60)},\n\nWe have received your support request. Your ticket number is ${d.ticketNumber}. Please keep it for reference.\n\nOur team will reply as soon as possible.\n\n${STUDENT_FOOTER}`,
  };
}

export function ticketReply(d: { studentName: string; ticketNumber: string; reply: string }): RenderedMail {
  const reply = trimTo(d.reply, 4000);
  const body = `<p>Hello ${esc(oneLine(d.studentName, 60))},</p><p>Our faculty has replied to your ticket <strong>${esc(d.ticketNumber)}</strong>:</p><div style="border-left:4px solid #C12223;background:#FFF5F5;padding:10px 14px;white-space:pre-wrap;">${esc(reply)}</div><p>If you still have a doubt, reply to this email or raise a new ticket.</p>`;
  return {
    subject: `Reply to your ticket ${oneLine(d.ticketNumber, 20)}`,
    html: shell('Our reply to your ticket', body, STUDENT_FOOTER),
    text: `Hello ${oneLine(d.studentName, 60)},\n\nOur faculty has replied to your ticket ${d.ticketNumber}:\n\n${reply}\n\nIf you still have a doubt, reply to this email or raise a new ticket.\n\n${STUDENT_FOOTER}`,
  };
}

export function orderConfirmation(d: OrderData): RenderedMail {
  const r = rows([['Order number', d.orderNumber], ['Items', d.itemsText], ['Total', `Rs. ${d.grandTotal}`], ['Payment', d.paymentMethod === 'cod' ? 'Cash on delivery' : `${d.paymentMethod} (${d.paymentStatus})`], ['Delivery to', `${d.fullName}, ${d.city}, ${d.state}`]]);
  const body = `<p>Hello ${esc(oneLine(d.fullName, 60))},</p><p>Thank you for your order. Here is a summary:</p>${r.html}`;
  return {
    subject: `Order ${oneLine(d.orderNumber, 20)} confirmed`,
    html: shell('Your order is confirmed', body, STUDENT_FOOTER),
    text: `Hello ${oneLine(d.fullName, 60)},\n\nThank you for your order. Here is a summary:\n\n${r.text}\n\n${STUDENT_FOOTER}`,
  };
}

export function enrollmentReceipt(d: { studentName: string; courseTitle: string; amountRupees: number | null }, siteUrl: string): RenderedMail {
  const link = `${siteUrl}/dashboard`;
  const r = rows([['Course', d.courseTitle], ['Amount paid', d.amountRupees === null ? null : `Rs. ${d.amountRupees}`]]);
  const body = `<p>Hello ${esc(oneLine(d.studentName, 60))},</p><p>You are enrolled. Your payment was received.</p>${r.html}<p><a href="${esc(link)}" style="color:#C12223;">Go to your dashboard</a></p>`;
  return {
    subject: `Enrolment confirmed: ${oneLine(d.courseTitle, 60)}`,
    html: shell('You are enrolled', body, STUDENT_FOOTER),
    text: `Hello ${oneLine(d.studentName, 60)},\n\nYou are enrolled. Your payment was received.\n\n${r.text}\n\nDashboard: ${link}\n\n${STUDENT_FOOTER}`,
  };
}

// ---------------------------------------------------------------- the morning digest for counsellors

export interface DigestRow { fullName: string; phone: string; targetExam: string | null; assignedTo: string | null; note: string }
export interface DigestData { dueFollowUps: DigestRow[]; newLeads: DigestRow[]; offersLapsingSoon: DigestRow[]; day: string }

function digestSection(title: string, items: DigestRow[], limit = 15): { html: string; text: string } {
  if (items.length === 0) return { html: '', text: '' };
  const shown = items.slice(0, limit);
  const more = items.length > limit ? `and ${items.length - limit} more in the admin` : '';
  const line = (r: DigestRow) => `${oneLine(r.fullName, 50)} · ${oneLine(r.phone, 20)}${r.targetExam ? ` · ${oneLine(r.targetExam, 40)}` : ''}${r.assignedTo ? ` · ${oneLine(r.assignedTo, 40)}` : ' · unassigned'}${r.note ? ` · ${oneLine(r.note, 60)}` : ''}`;
  const html = `<h3 style="margin:18px 0 6px;font-size:15px;">${esc(title)} (${items.length})</h3><ul style="margin:0;padding-left:18px;">${shown.map((r) => `<li style="margin:3px 0;">${esc(line(r))}</li>`).join('')}${more ? `<li style="margin:3px 0;color:#667085;">${esc(more)}</li>` : ''}</ul>`;
  const text = `${title} (${items.length})\n${shown.map((r) => `- ${line(r)}`).join('\n')}${more ? `\n- ${more}` : ''}`;
  return { html, text };
}

export function adminLeadsDigest(d: DigestData, siteUrl: string): RenderedMail {
  const sections = [digestSection('Follow-ups due today or overdue', d.dueFollowUps), digestSection('New leads in the last 24 hours', d.newLeads), digestSection('5% codes that lapse within 24 hours', d.offersLapsingSoon)];
  const link = `${siteUrl}/admin/leads`;
  const parts: string[] = [];
  if (d.dueFollowUps.length) parts.push(`${d.dueFollowUps.length} follow-up${d.dueFollowUps.length === 1 ? '' : 's'} due`);
  if (d.newLeads.length) parts.push(`${d.newLeads.length} new`);
  if (d.offersLapsingSoon.length) parts.push(`${d.offersLapsingSoon.length} code${d.offersLapsingSoon.length === 1 ? '' : 's'} lapsing`);
  return {
    subject: `Leads for ${oneLine(d.day, 12)}: ${parts.join(', ')}`,
    html: shell('Leads for today', `${sections.map((x) => x.html).join('')}<p style="margin-top:18px;"><a href="${esc(link)}" style="color:#C12223;">Open leads in admin</a></p>`, ADMIN_FOOTER),
    text: `Leads for ${d.day}\n\n${sections.map((x) => x.text).filter(Boolean).join('\n\n')}\n\nOpen: ${link}`,
  };
}

// ---------------------------------------------------------------- follow-up emails to leads (only to those who agreed to email)

export interface FollowUpData {
  /** Which step of the series: 24h, 48h, 5d, 10d, 15d, 30d, 45d, 3m, 6m. */
  stepId: string;
  firstName: string | null;
  academyName: string;
  phone: string;
  siteUrl: string;
  courseTitle: string | null;
  courseSlug: string | null;
  exam: string | null;
  counsellorName: string | null;
  /** Only a code that is still valid. */
  offer: { percent: number; code: string; validUntil: Date | null } | null;
  unsubscribeUrl: string;
}

/** Plain text with web addresses turned into links. The text is escaped first, so nothing a person typed can become markup. */
function linkify(text: string): string {
  return esc(text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#C12223;">$1</a>');
}

export function leadFollowUp(d: FollowUpData): RenderedMail {
  const topic = d.courseTitle ?? d.exam ?? 'our courses';
  const exam = d.exam ?? 'your exam';
  const courseUrl = d.courseSlug ? `${d.siteUrl}/courses/${d.courseSlug}` : `${d.siteUrl}/courses`;
  const who = d.counsellorName ? `Your counsellor, ${d.counsellorName}, has your details and will be in touch.` : 'Our team has your details and will be in touch.';
  const offer = d.offer
    ? `Your ${d.offer.percent}% special code ${d.offer.code} ${d.offer.validUntil ? `is valid until ${formatIst(d.offer.validUntil)}` : 'is still valid'}. Tell your counsellor when you enrol and they will apply it.`
    : null;
  const quiz = `${d.siteUrl}/daily-quiz`;
  const affairs = `${d.siteUrl}/current-affairs`;

  const BODIES: Record<string, { subject: string; paragraphs: (string | null)[] }> = {
    '24h': {
      subject: `Thanks for your interest in ${topic}`,
      paragraphs: [`Thank you for asking about ${topic}. ${who}`, offer, `You can see the full details of the course here: ${courseUrl}`, 'If you have a question, just reply to this email.'],
    },
    '48h': {
      subject: `Any questions about ${topic}?`,
      paragraphs: [
        'Before joining, most students ask the same things: how the classes run, what the fee includes, when the batch starts and how to join. All of it is on the course page:',
        courseUrl,
        'If you would rather talk it through, reply to this email with a good time to call you.',
        offer,
      ],
    },
    '5d': {
      subject: `What you get with ${topic}`,
      paragraphs: [
        'Choosing a course is a big decision, so take your time. These are the things worth looking at: the syllabus and what is included, the faculty, the batch start date and the fee. You will find them all here:',
        courseUrl,
        'We are glad to go through any of it with you. Just reply to this email.',
      ],
    },
    '10d': {
      subject: 'Free practice while you decide',
      paragraphs: [`While you decide, there is no need to stop preparing. Our daily quiz and current affairs are free for everyone:`, quiz, affairs, 'And if a call would help, reply to this email.'],
    },
    '15d': {
      subject: `How is your ${exam} preparation going?`,
      paragraphs: [`How is your ${exam} preparation going? If you tell us where you are stuck, whether it is a subject, a routine or which course to pick, we will point you in the right direction.`, 'Just reply to this email.'],
    },
    '30d': {
      subject: `A month since you asked about ${topic}`,
      paragraphs: [`It has been a month since you asked about ${topic}. If you are still deciding, the course page has the latest details, including the batch dates:`, courseUrl, 'If your plans have changed, that is perfectly all right.'],
    },
    '45d': {
      subject: `Still thinking about ${topic}?`,
      paragraphs: [`Still preparing for ${exam}? A short call with a counsellor can save you time in choosing the right course. Reply with a time that suits you, or call us on ${d.phone}.`],
    },
    '3m': {
      subject: `Checking in on your ${exam} preparation`,
      paragraphs: [
        `Exams come round quickly. If you are still preparing for ${exam}, we are happy to help you plan the months ahead.`,
        `The daily quiz and current affairs are free anytime: ${quiz} and ${affairs}`,
        `Our courses: ${courseUrl}`,
      ],
    },
    '6m': {
      subject: `A last note from ${d.academyName}`,
      paragraphs: [
        `This is our last email about your enquiry. If you are still preparing for ${exam}, you are always welcome back: ${d.siteUrl}/courses, or call us on ${d.phone}.`,
        'We will not email you about this enquiry again. We wish you the very best.',
      ],
    },
  };

  const body = BODIES[d.stepId] ?? BODIES['24h'];
  const paragraphs = body.paragraphs.filter((p): p is string => p !== null);
  const hello = `Hello ${d.firstName ?? 'there'},`;
  const reason = `You are getting this because you asked ${d.academyName} to contact you and agreed to email.`;
  const html = `<p>${esc(hello)}</p>${paragraphs.map((p) => `<p>${linkify(p)}</p>`).join('')}<p style="font-size:12px;color:#667085;">${esc(reason)} <a href="${esc(d.unsubscribeUrl)}" style="color:#667085;">Unsubscribe</a> and we will stop.</p>`;
  const text = `${hello}\n\n${paragraphs.join('\n\n')}\n\n${reason}\nUnsubscribe: ${d.unsubscribeUrl}`;
  return { subject: oneLine(body.subject, 120), html: shell(d.academyName, html, STUDENT_FOOTER), text };
}

export function testMail(): RenderedMail {
  return {
    subject: 'GYANAM test email',
    html: shell('Test email', '<p>If you can read this, the website can send email.</p>', STUDENT_FOOTER),
    text: `If you can read this, the website can send email.\n\n${STUDENT_FOOTER}`,
  };
}
