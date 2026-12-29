import { CONTACT_CHANNELS, type CaptureTrigger } from '@/lib/assistant/capture';

/** What a lead captured by the website chat records about how it was captured. Pure, so it can be tested. */

export interface LeadCaptureInput {
  fullName: string;
  phone: string;
  email?: string | null;
  targetExam: string | null;
  note: string | null;
  conversationId: string | null;
  trigger: CaptureTrigger;
  visitorId?: string | null;
  /** Channels the visitor agreed to. The contact card names all four; a callback agreed to in chat covers calls only. */
  consentChannels?: string[];
  /** The special offer the visitor was shown on the contact card, if any (taken only if still valid). */
  offerId?: string | null;
  /** The course page they were on when the offer card appeared (used when the chat has not shown them a course). */
  courseSlug?: string | null;
}

const TRIGGER_TEXT: Record<CaptureTrigger, string> = {
  callback: 'asked for a call back',
  engage: 'shared details when the chat offered a counsellor',
  exit: 'shared details on the way out',
  chat: 'agreed to a call back while chatting',
  unavailable: 'asked about an exam we do not offer yet',
  course: 'shared details to see a course',
  offer: 'took the special offer on a course page',
};

/** The one-line note an admin sees on the lead: how it came in, and anything the visitor said they want. */
export function leadMessage(input: Pick<LeadCaptureInput, 'trigger' | 'note'>, interestedIn: string | null = null): string {
  const how = `Website chat: ${TRIGGER_TEXT[input.trigger]}.${interestedIn ? ` Interested in: ${interestedIn}.` : ''}`;
  return input.note ? `${how} ${input.note}` : how;
}

const KNOWN = new Set<string>(CONTACT_CHANNELS);

/** Only channels we know about, each once; a callback agreed in chat is a call and nothing else. */
export function cleanConsent(channels: string[] | undefined, trigger: CaptureTrigger): string[] {
  const wanted = (channels ?? (trigger === 'chat' ? ['call'] : [...CONTACT_CHANNELS])).filter((c) => KNOWN.has(c));
  return [...new Set(wanted)];
}
