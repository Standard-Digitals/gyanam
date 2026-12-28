import { firstName, formatIst } from '@/lib/assistant/capture';
import { offerExpired } from '@/lib/offerDeadline';

/**
 * How a counsellor reaches a lead from the admin Leads table: a call link and a WhatsApp link with a message written in
 * advance (the counsellor can edit it before sending). Plain functions with no I/O, safe to use in the browser.
 */

/** A 12-digit number starting 91, from the ways Indian mobile numbers get typed. Null if it does not look like one. */
export function indianMobile(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `91${digits.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return digits;
  return null;
}

export function telLink(phone: string): string | null {
  const n = indianMobile(phone);
  return n ? `tel:+${n}` : null;
}

export function whatsappLink(phone: string, message: string): string | null {
  const n = indianMobile(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(message.slice(0, 600))}` : null;
}

export type ContactChannel = 'call' | 'whatsapp' | 'sms' | 'email';

/**
 * A lead that recorded what it agreed to may be contacted only that way. One with no record (older forms, the hero query)
 * asked to be contacted when it filled the form, so it is not blocked.
 */
export function canContact(consentChannels: string[], channel: ContactChannel): boolean {
  return consentChannels.length === 0 || consentChannels.includes(channel);
}

export interface LeadForMessage {
  fullName: string;
  targetExam: string | null;
  /** The course they were looking at in the chat; named in preference to the exam. */
  courseTitle?: string | null;
  source: string;
  offerCode: string | null;
  offerPercent: number | null;
  /** When the code stops being honoured; null if it has no deadline. */
  offerExpiresAt?: string | null;
}

/** The first WhatsApp message to a lead. Only says what is true: where they came from, and the offer if they took it. */
export function whatsappMessage(lead: LeadForMessage, counsellor: string | null, now: Date = new Date()): string {
  const hi = `Hi ${firstName(lead.fullName) ?? 'there'}, this is ${counsellor ?? 'a counsellor'} from Gyanm Academy.`;
  const about = lead.courseTitle ?? lead.targetExam;
  const exam = about ? ` for ${about}` : '';
  const ask = lead.source === 'AI_ASSISTANT' ? `You were chatting with our assistant on the website${exam}.` : `Thank you for your enquiry${exam}.`;
  // A code past its deadline is not mentioned: it is the counsellor's call whether to honour it.
  const live = lead.offerCode && lead.offerPercent && !offerExpired(lead.offerExpiresAt, now);
  const until = lead.offerExpiresAt ? ` (valid until ${formatIst(new Date(lead.offerExpiresAt))})` : '';
  const offer = live ? ` Your ${lead.offerPercent}% special discount code is ${lead.offerCode}${until}; I will apply it when you enrol.` : '';
  return `${hi} ${ask} When is a good time to call you?${offer}`;
}
