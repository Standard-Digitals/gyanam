'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Check, MessageCircle, Phone, RotateCcw, Send, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import type { Card, Choice, CourseCard } from '@/lib/assistant/types';
import { parseSseBuffer } from '@/lib/assistant/sse';
import { cleanBatchDate } from '@/lib/assistant/format';
import { CAPTURE_COPY, COURSE_OFFER_ASK, courseOfferDue, courseOfferGranted, courseSlugFromPath, exitIntentEligible, firstName, formatCountdown, greetingFor, MAX_NUDGES, nudgeText, shouldAskForContact, shouldNudge, thanksCourse, thanksMessage, thanksUnavailable } from '@/lib/assistant/capture';

type OfferShown = { code: string; percent: number; validUntil?: string | null };

type Variant = 'callback' | 'engage' | 'exit' | 'unavailable' | 'course' | 'offer';
interface Visitor {
  name: string | null;
  hasLead: boolean;
  returning: boolean;
}

interface Props {
  name: string;
  helpline: string;
  helplineHref: string;
}

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  cards?: Card[];
  /** Quick-reply buttons under this message (the closing question). They go away once the visitor replies. */
  choices?: Choice[];
  /** Server id of an assistant message, once it is saved: needed for the thumbs. */
  serverId?: string;
  feedback?: 1 | -1;
  kind?: 'text' | 'lead-form' | 'lead-done';
  /** Which contact card a lead-form message is. */
  variant?: Variant;
  /** The exam the visitor asked for, on the form for an exam we do not offer. */
  exam?: string;
  /** The course they chose, on the form that asks for details first. */
  courseTitle?: string;
  courseSlug?: string;
  refId?: string;
}

const STORAGE_KEY = 'gyanm_assistant_conversation';
const ASKED_FLAG = 'gyanm_contact_asked';
const DETAILS_OK_FLAG = 'gyanm_details_ok';
/** A message the chat sends for the visitor (after a form), not typed by them. The server and the model see it; the screen does not. */
const AUTO_PREFIX = '[auto] ';
const EXIT_FLAG = 'gyanm_exit_shown';
const NUDGE_KEY = 'gyanm_nudges';
const COURSE_OFFER_FLAG = 'gyanm_course_offer';
const STARTERS = ['Find the right course for me', 'Course fees and offers', 'Where are your centres?', 'Talk to the team'];

const uid = () => Math.random().toString(36).slice(2);
/** Old buttons are removed as soon as the visitor answers, so they cannot be tapped twice. */
const withoutChoices = (list: Msg[]): Msg[] => list.map((m) => (m.choices ? { ...m, choices: undefined } : m));
const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

function readStored(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
function writeStored(id: string | null) {
  try {
    if (id) sessionStorage.setItem(STORAGE_KEY, id);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // storage can be blocked; the chat still works for this page view
  }
}

function readFlag(key: string): boolean {
  try {
    return sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
function writeFlag(key: string) {
  try {
    sessionStorage.setItem(key, '1');
  } catch {
    // the card may then be offered again on this page view, which is harmless
  }
}

/** Plain text with the occasional site link made clickable. Anything the model wrote is shown as text, never as HTML. */
function RichLine({ text }: { text: string }) {
  const clean = text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#+\s*/gm, '');
  const parts = clean.split(/(\/(?:courses|study-material|downloads|daily-quiz|current-affairs|contact|faq|about)[A-Za-z0-9/_-]*|https?:\/\/\S+)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (/^\/(courses|study-material|downloads|daily-quiz|current-affairs|contact|faq|about)/.test(p)) {
          return (
            <Link key={i} href={p} className="underline decoration-[#C12223]/40 underline-offset-2 text-[#C12223] font-semibold">
              {p}
            </Link>
          );
        }
        if (/^https?:\/\//.test(p)) {
          return (
            <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="underline text-[#C12223] break-all">
              {p}
            </a>
          );
        }
        return <React.Fragment key={i}>{p}</React.Fragment>;
      })}
    </>
  );
}

function CourseCardView({ card }: { card: CourseCard }) {
  return (
    <div className="mt-2 rounded-xl border border-[#F3DCDD] bg-white p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] font-bold leading-snug text-[#1F1A1C]">{card.title}</p>
        {card.badge && <span className="shrink-0 rounded-full bg-[#FDEAE9] px-2 py-0.5 text-[10px] font-bold text-[#C12223]">{card.badge}</span>}
      </div>
      <p className="mt-1 text-[11px] text-[#6a6368]">
        {card.exam} · {card.language} · {card.duration}
      </p>
      <div className="mt-2 flex items-end justify-between gap-2">
        <div>
          <span className="text-base font-black text-[#1F1A1C]">{rupees(card.price)}</span>
          {card.originalPrice > card.price && <span className="ml-1.5 text-[11px] text-[#9a9396] line-through">{rupees(card.originalPrice)}</span>}
          <p className="text-[11px] text-[#6a6368]">Batch starts {cleanBatchDate(card.startDate)}</p>
        </div>
        <Link href={card.url} className="rounded-lg bg-[#C12223] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#A91C1D]">
          View course
        </Link>
      </div>
    </div>
  );
}

function LeadForm({ variant, conversationId, exam: initialExam, courseTitle, courseSlug, skipLabel, onSkip, onDone }: { variant: Variant; conversationId: string | null; exam?: string; courseTitle?: string; courseSlug?: string; skipLabel?: string; onSkip?: () => void; onDone: (firstName: string, refId: string, offer: OfferShown | null) => void }) {
  const copy = CAPTURE_COPY[variant];
  // A special offer with a real time limit (set by our server) goes with the offered and the exit cards, not with an explicit call-back request.
  const [offer, setOffer] = useState<{ id: string; percent: number } | null>(null);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (variant !== 'offer') return; // only the offer card carries the special offer: no form asks for details and an offer at once
    let cancelled = false;
    fetch('/api/assistant/offer', { method: 'POST' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { offer: { id: string; percent: number; secondsLeft: number } | null } | null) => {
        if (cancelled || !d?.offer) return;
        setOffer({ id: d.offer.id, percent: d.offer.percent });
        setLeft(d.offer.secondsLeft);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [variant]);
  const running = left > 0;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [running]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [exam, setExam] = useState(initialExam ?? '');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/assistant/lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, phone, email: email.trim() || undefined, exam: exam || undefined, trigger: variant, consent, conversationId, offerId: offer && left > 0 ? offer.id : undefined, courseSlug }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not send your details. Please try again.');
        return;
      }
      onDone(data.firstName || firstName(name) || name.trim().split(/\s+/)[0], data.refId, data.offer ?? null);
    } catch {
      setError('Could not send your details. Please check your connection.');
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full rounded-lg border border-[#F3DCDD] bg-white px-3 py-2 text-[13px] text-[#1F1A1C] placeholder:text-[#a99fa3] focus:border-[#C12223] focus:outline-none focus:ring-2 focus:ring-[#C12223]/15';
  return (
    <form onSubmit={submit} className="mt-2 space-y-2 rounded-xl border border-[#F3DCDD] bg-white p-3 shadow-sm">
      <p className="text-[13px] font-bold text-[#1F1A1C]">{copy.title}</p>
      <p className="text-[11.5px] leading-snug text-[#6a6368]">{copy.intro}</p>
      {courseTitle && <p className="rounded-lg bg-[#F3EBEA] px-2.5 py-1.5 text-[12px] font-bold leading-snug text-[#1F1A1C]">{courseTitle}</p>}
      {offer && (
        <p className={`rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold leading-snug ${running ? 'bg-[#FDEAE9] text-[#C12223]' : 'bg-[#F3EBEA] text-[#8A7A7B]'}`}>
          {running ? `Special offer: ${offer.percent}% off. Share your details within ${formatCountdown(left)} to lock it.` : 'The special offer has ended, but our counsellor will still call you.'}
        </p>
      )}
      <input className={field} placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} autoComplete="name" />
      <input className={field} placeholder="10-digit mobile number" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} required inputMode="numeric" autoComplete="tel-national" />
      <input className={field} type="email" placeholder="Email (optional)" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} autoComplete="email" />
      <input className={field} placeholder="Exam you are preparing for (optional)" value={exam} onChange={(e) => setExam(e.target.value)} maxLength={80} />
      <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-snug text-[#6a6368]">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 accent-[#C12223]" required />
        <span>
          Yes, Gyanm may contact me by call, WhatsApp, SMS or email about my enquiry and its courses. See our{' '}
          <a href="/privacy-policy" target="_blank" rel="noopener noreferrer" className="font-semibold text-[#C12223] underline">
            Privacy Policy
          </a>
          .
        </span>
      </label>
      {error && <p className="text-[11px] font-semibold text-[#C12223]">{error}</p>}
      <button type="submit" disabled={busy || !consent || phone.length !== 10 || name.trim().length < 2} className="w-full rounded-lg bg-[#C12223] py-2 text-[13px] font-bold text-white transition hover:bg-[#A91C1D] disabled:cursor-not-allowed disabled:opacity-50">
        {busy ? 'Sending…' : copy.button}
      </button>
      {onSkip && (
        <button type="button" onClick={onSkip} className="w-full text-center text-[12px] font-semibold text-[#6a6368] underline">
          {skipLabel ?? 'No thanks, show me other courses'}
        </button>
      )}
    </form>
  );
}

export function AssistantWidget({ name, helpline, helplineHref }: Props) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  // The closing question and buttons that come after the form for an exam we do not offer: held back until the form is filled in or skipped.
  const afterFormRef = useRef<{ tail: string; choices: Choice[] } | null>(null);
  const releaseAfterForm = useCallback(() => {
    const held = afterFormRef.current;
    afterFormRef.current = null;
    if (!held || (!held.tail && held.choices.length === 0)) return;
    setMessages((p) => [...p, { id: uid(), role: 'assistant', content: held.tail || 'Would you like to look at one of those instead?', choices: held.choices.length > 0 ? held.choices : undefined }]);
  }, []);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState('');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const restored = useRef(false);
  const [visitor, setVisitor] = useState<Visitor>({ name: null, hasLead: false, returning: false });
  const hasLeadRef = useRef(false);
  const visitorRef = useRef<string | null>(null);
  const userMessages = useRef(0);
  const enteredAt = useRef(Date.now());
  // The small bubble beside the closed chat button.
  const [nudge, setNudge] = useState<{ text: string; attempt: number } | null>(null);
  const lastEventAt = useRef(Date.now());
  const nudgesShown = useRef(0);
  const openRef = useRef(false);

  const hidden = pathname.startsWith('/dashboard') || pathname.startsWith('/admin');

  useEffect(() => {
    hasLeadRef.current = visitor.hasLead;
    visitorRef.current = visitor.name;
  }, [visitor.hasLead, visitor.name]);

  // Who is this? Gives a first-time visitor their cookie id, and tells us whether to welcome them back by name.
  useEffect(() => {
    if (hidden) return;
    fetch('/api/assistant/profile')
      .then((r) => (r.ok ? r.json() : null))
      .then((p: Visitor | null) => {
        if (p) setVisitor({ name: p.name ?? null, hasLead: Boolean(p.hasLead), returning: Boolean(p.returning) });
      })
      .catch(() => undefined);
  }, [hidden]);

  // About to leave: offer the contact card once, if they have been here a little while and have not left details.
  useEffect(() => {
    if (hidden) return;
    let hiddenAt = 0;
    const showExitCard = () => {
      if (!exitIntentEligible({ secondsOnSite: (Date.now() - enteredAt.current) / 1000, hasLead: hasLeadRef.current, alreadyShown: readFlag(EXIT_FLAG) })) return;
      writeFlag(EXIT_FLAG);
      setOpen(true);
      setMessages((p) => (p.some((m) => m.kind === 'lead-form') ? p : [...withoutChoices(p), { id: uid(), role: 'assistant', content: '', kind: 'lead-form', variant: 'exit' }]));
    };
    // Desktop: the pointer leaves through the top of the window (towards the tabs or the address bar).
    // The last position seen before the pointer leaves is usually a few pixels from the edge, not exactly 0; and with no
    // element to move to (relatedTarget) it is leaving the window, not moving inside the page.
    const onMouseOut = (e: MouseEvent) => {
      if (!e.relatedTarget && e.clientY < 12) showExitCard();
    };
    const onLeave = (e: MouseEvent) => {
      if (e.clientY < 12) showExitCard();
    };
    // Phone: they switched to another app or tab and have just come back.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 3000 && window.matchMedia('(pointer: coarse)').matches) showExitCard();
    };
    document.addEventListener('mouseout', onMouseOut);
    document.documentElement.addEventListener('mouseleave', onLeave);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('mouseout', onMouseOut);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [hidden]);

  // Opening or closing the chat counts as something happening on the page, and an open chat is never nudged.
  useEffect(() => {
    openRef.current = open;
    lastEventAt.current = Date.now();
    if (open) setNudge(null);
  }, [open]);

  // After 2.5 quiet minutes with the chat closed and no details left, a small bubble offers help. At most three a session, never over a form
  // or a payment page, and it goes away by itself.
  useEffect(() => {
    if (hidden) return;
    lastEventAt.current = Date.now(); // moving to another page is activity too
    try {
      nudgesShown.current = Number(sessionStorage.getItem(NUDGE_KEY)) || 0;
    } catch {
      // storage blocked: the count restarts on every page, which is acceptable
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') lastEventAt.current = Date.now();
    };
    document.addEventListener('visibilitychange', onVisible);
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    const tick = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (!shouldNudge({ now: Date.now(), lastEventAt: lastEventAt.current, shown: nudgesShown.current, chatOpen: openRef.current, hasLead: hasLeadRef.current, path: pathname })) return;
      nudgesShown.current += 1;
      try {
        sessionStorage.setItem(NUDGE_KEY, String(nudgesShown.current));
      } catch {
        // see above
      }
      lastEventAt.current = Date.now();
      setNudge({ text: nudgeText(nudgesShown.current, pathname), attempt: nudgesShown.current });
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => setNudge(null), 20000);
    }, 5000);
    return () => {
      clearInterval(tick);
      clearTimeout(hideTimer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [hidden, pathname]);

  // Five minutes on one course page, with the tab in front of them: the chat opens by itself, once a session. Someone we know gets a
  // discount code straight away; someone we do not know gets the offer card, whose clock our server keeps.
  useEffect(() => {
    const slug = courseSlugFromPath(pathname);
    if (hidden || !slug) return;
    let visibleMs = 0;
    let busy = false;
    const tick = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      visibleMs += 1000;
      if (busy || !courseOfferDue({ slug, visibleMs, chatOpen: openRef.current, alreadyMade: readFlag(COURSE_OFFER_FLAG) })) return;
      busy = true;
      writeFlag(COURSE_OFFER_FLAG);
      const show = (m: Msg[]) => {
        setOpen(true);
        setMessages((p) => [...withoutChoices(p), ...m]);
      };
      if (hasLeadRef.current) {
        fetch('/api/assistant/offer/grant', { method: 'POST' })
          .then((r) => (r.ok ? r.json() : null))
          .then((d: { offer: OfferShown | null } | null) => {
            if (d?.offer) show([{ id: uid(), role: 'assistant', content: courseOfferGranted(visitorRef.current, d.offer) }]);
          })
          .catch(() => undefined);
      } else {
        show([{ id: uid(), role: 'assistant', content: COURSE_OFFER_ASK }, { id: uid(), role: 'assistant', content: '', kind: 'lead-form', variant: 'offer', courseSlug: slug }]);
      }
    }, 1000);
    return () => clearInterval(tick);
  }, [hidden, pathname]);

  // Bring back the visible chat after a full page reload.
  useEffect(() => {
    if (restored.current || hidden) return;
    restored.current = true;
    const stored = readStored();
    if (!stored) return;
    setConversationId(stored);
    fetch(`/api/assistant/chat?conversationId=${encodeURIComponent(stored)}`)
      .then((r) => (r.ok ? r.json() : { messages: [] }))
      .then((d: { messages: { id: string; role: 'user' | 'assistant'; content: string; feedback: number | null }[] }) => {
        if (d.messages?.length) {
          // What they asked before the reload still counts towards offering the contact card.
          userMessages.current = Math.max(userMessages.current, d.messages.filter((m) => m.role === 'user').length);
          setMessages(d.messages.filter((m) => !(m.role === 'user' && m.content.startsWith(AUTO_PREFIX))).map((m) => ({ id: m.id, serverId: m.id, role: m.role, content: m.content, feedback: m.feedback === 1 ? 1 : m.feedback === -1 ? -1 : undefined })));
        }
      })
      .catch(() => undefined);
  }, [hidden]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, status, open]);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const patchLast = useCallback((fn: (m: Msg) => Msg) => {
    setMessages((prev) => {
      if (prev.length === 0) return prev;
      const copy = [...prev];
      copy[copy.length - 1] = fn(copy[copy.length - 1]);
      return copy;
    });
  }, []);

  const addAssistantNote = (content: string) => setMessages((p) => [...p, { id: uid(), role: 'assistant', content }]);

  const send = useCallback(
    async (raw: string, opts?: { auto?: boolean }) => {
      const text = raw.trim();
      if (!text || sending) return;
      if (text.toLowerCase() === 'talk to the team') {
        setMessages((p) => [...withoutChoices(p), { id: uid(), role: 'user', content: text }, { id: uid(), role: 'assistant', content: 'Of course. Leave your details and the team will call you back.', kind: 'lead-form', variant: 'callback' }]);
        setInput('');
        return;
      }
      setInput('');
      afterFormRef.current = null; // they wrote something else: the held question is no longer what they are answering
      userMessages.current += 1;
      lastEventAt.current = Date.now();
      if (!opts?.auto) setMessages((p) => [...withoutChoices(p), { id: uid(), role: 'user', content: text }]);
      else setMessages((p) => withoutChoices(p));
      setSending(true);
      setStatus('');
      let assistantStarted = false;
      let tailStarted = false;
      // For an exam we do not offer: the form comes first, and the follow-up question and buttons wait for it.
      let holding = false;
      let heldTail = '';
      let heldChoices: Choice[] = [];
      let discardHeld = false;
      try {
        const res = await fetch('/api/assistant/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: opts?.auto ? AUTO_PREFIX + text : text, conversationId, pageUrl: window.location.pathname, detailsOk: readFlag(DETAILS_OK_FLAG) }),
        });
        if (!res.ok || !res.body) {
          const data = await res.json().catch(() => ({}));
          addAssistantNote(data.error || `Sorry, the chat is not working right now. You can call us on ${helpline}.`);
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parsed = parseSseBuffer(buffer);
          buffer = parsed.rest;
          for (const event of parsed.events) {
            if (event.type === 'meta') {
              setConversationId(event.conversationId);
              writeStored(event.conversationId);
            } else if (event.type === 'status') {
              setStatus(event.label);
            } else if (event.type === 'text') {
              setStatus('');
              if (event.part === 'tail') {
                // The closing question is its own message, after the cards.
                if (holding) {
                  heldTail += event.delta;
                } else if (!tailStarted) {
                  tailStarted = true;
                  setMessages((p) => [...p, { id: uid(), role: 'assistant', content: event.delta }]);
                } else {
                  patchLast((m) => ({ ...m, content: m.content + event.delta }));
                }
              } else if (!assistantStarted) {
                assistantStarted = true;
                setMessages((p) => [...p, { id: uid(), role: 'assistant', content: event.delta }]);
              } else {
                patchLast((m) => ({ ...m, content: m.content + event.delta }));
              }
            } else if (event.type === 'form') {
              if (event.variant === 'course') {
                // The details come only after the form: nothing else the reply held back is shown.
                holding = true;
                discardHeld = true;
                setMessages((p) => [...withoutChoices(p), { id: uid(), role: 'assistant', content: '', kind: 'lead-form', variant: 'course', exam: event.exam, courseSlug: event.courseSlug, courseTitle: event.courseTitle }]);
              } else if (!hasLeadRef.current) {
                // Someone who has already left their details is not asked again: the question and buttons come straight away.
                holding = true;
                writeFlag(ASKED_FLAG);
                setMessages((p) => [...withoutChoices(p), { id: uid(), role: 'assistant', content: '', kind: 'lead-form', variant: 'unavailable', exam: event.exam }]);
              }
            } else if (event.type === 'cards') {
              patchLast((m) => ({ ...m, cards: event.cards }));
            } else if (event.type === 'choices') {
              if (holding) heldChoices = event.choices;
              else patchLast((m) => ({ ...m, choices: event.choices }));
            } else if (event.type === 'profile') {
              setVisitor((v) => ({ ...v, name: event.name, hasLead: true }));
            } else if (event.type === 'done') {
              if (holding) {
                // The form is the last message, so the thumbs belong to the reply above it.
                setMessages((p) => {
                  const at = p.map((m) => m.kind === 'lead-form').lastIndexOf(true);
                  if (at <= 0) return p;
                  const copy = [...p];
                  copy[at - 1] = { ...copy[at - 1], serverId: event.messageId };
                  return copy;
                });
              } else {
                patchLast((m) => ({ ...m, serverId: event.messageId }));
              }
            } else if (event.type === 'error') {
              if (assistantStarted) patchLast((m) => m);
              else addAssistantNote(event.message);
            }
          }
        }
      } catch {
        addAssistantNote(`I lost the connection for a moment. Please try again, or call us on ${helpline}.`);
      } finally {
        setSending(false);
        setStatus('');
        if (holding && !discardHeld) afterFormRef.current = { tail: heldTail, choices: heldChoices };
        // The form now comes where it belongs: when they choose a course (or ask for one we do not have), not after a number of messages.
      }
    },
    [conversationId, helpline, patchLast, sending]
  );

  const vote = async (m: Msg, value: 1 | -1) => {
    if (!m.serverId || m.feedback) return;
    setMessages((p) => p.map((x) => (x.id === m.id ? { ...x, feedback: value } : x)));
    fetch('/api/assistant/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messageId: m.serverId, value }) }).catch(() => undefined);
  };

  const reset = () => {
    setMessages([]);
    setConversationId(null);
    writeStored(null);
    setInput('');
    userMessages.current = 0;
  };

  // Tapping the bubble opens the chat. The last nudge offers a counsellor, so it opens straight onto the contact card.
  const openFromNudge = () => {
    const askForContact = nudge?.attempt === MAX_NUDGES && !hasLeadRef.current && !readFlag(ASKED_FLAG);
    setNudge(null);
    setOpen(true);
    if (askForContact) {
      writeFlag(ASKED_FLAG);
      setMessages((p) => (p.some((m) => m.kind === 'lead-form') ? p : [...withoutChoices(p), { id: uid(), role: 'assistant', content: '', kind: 'lead-form', variant: 'engage' }]));
    }
  };

  if (hidden) return null;

  const showStarters = messages.length === 0;

  return (
    <>
      {!open && nudge && (
        <div role="status" className="fixed bottom-[88px] right-6 z-50 max-w-[260px] rounded-2xl rounded-br-sm border border-[#F3DCDD] bg-white p-3 pr-8 text-[13px] leading-snug text-[#1F1A1C] shadow-xl">
          <button type="button" onClick={openFromNudge} className="text-left focus:outline-none focus-visible:underline">
            {nudge.text}
          </button>
          <button type="button" onClick={() => setNudge(null)} aria-label="Dismiss" className="absolute right-1.5 top-1.5 rounded p-1 text-[#8A7A7B] hover:text-[#1F1A1C]">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Chat with ${name}`}
          className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 rounded-full bg-[#C12223] py-2.5 pl-2.5 pr-4 text-white shadow-xl shadow-[#C12223]/30 transition hover:bg-[#A91C1D] hover:shadow-2xl focus:outline-none focus-visible:ring-4 focus-visible:ring-[#C12223]/30"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15">
            <MessageCircle className="h-5 w-5" />
          </span>
          <span className="hidden text-sm font-bold sm:block">Chat with us</span>
        </button>
      )}

      {open && (
        <div
          role="dialog"
          aria-label={`Chat with ${name}`}
          className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#FBF6F4] sm:inset-auto sm:bottom-6 sm:right-6 sm:h-[34rem] sm:max-h-[calc(100vh-3rem)] sm:w-[24rem] sm:rounded-2xl sm:border sm:border-[#F3DCDD] sm:shadow-2xl"
        >
          <header className="flex items-center gap-3 bg-gradient-to-br from-[#8C1316] to-[#C12223] px-4 py-3 text-white">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-sm font-black">{name.charAt(0)}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-heading text-sm font-black leading-tight">{name}</p>
              <p className="truncate text-[11px] text-white/80">Gyanm&apos;s digital mentor</p>
            </div>
            <button type="button" onClick={reset} aria-label="Start a new chat" title="New chat" className="rounded-lg p-2 text-white/80 transition hover:bg-white/10 hover:text-white">
              <RotateCcw className="h-4 w-4" />
            </button>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close chat" className="rounded-lg p-2 text-white/80 transition hover:bg-white/10 hover:text-white">
              <X className="h-5 w-5" />
            </button>
          </header>

          <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-3.5 py-4 [scrollbar-width:thin] [scrollbar-color:#E8C9CA_transparent]" aria-live="polite">
            <div className="max-w-[88%] rounded-2xl rounded-bl-sm border border-[#F3DCDD] bg-white px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[#1F1A1C]">
              {greetingFor({ assistantName: name, name: visitor.name, returning: visitor.returning })}
            </div>

            {messages.map((m) => (
              <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : 'flex flex-col items-start'}>
                {m.kind === 'lead-done' ? (
                  <div className="flex max-w-[92%] items-start gap-2 rounded-2xl rounded-bl-sm border border-[#cfe8d6] bg-[#eaf6ee] px-3.5 py-2.5 text-[13px] text-[#1c5c33]">
                    <Check className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      <RichLine text={m.content} />
                    </span>
                  </div>
                ) : m.content === '' ? null : (
                  <div className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed ${m.role === 'user' ? 'rounded-br-sm bg-[#C12223] text-white' : 'rounded-bl-sm border border-[#F3DCDD] bg-white text-[#1F1A1C]'}`}>
                    {m.role === 'assistant' ? <RichLine text={m.content} /> : m.content}
                  </div>
                )}
                {m.kind === 'lead-form' && (
                  <div className="w-[92%]">
                    <LeadForm
                      variant={m.variant ?? 'callback'}
                      exam={m.exam}
                      courseTitle={m.variant === 'course' ? m.courseTitle : undefined}
                      courseSlug={m.variant === 'offer' ? m.courseSlug : undefined}
                      skipLabel={m.variant === 'course' ? 'No thanks, just show me the details' : undefined}
                      conversationId={conversationId}
                      onSkip={
                        m.variant === 'unavailable'
                          ? () => {
                              setMessages((p) => p.filter((x) => x.id !== m.id));
                              releaseAfterForm();
                            }
                          : m.variant === 'course'
                            ? () => {
                                writeFlag(DETAILS_OK_FLAG); // for the rest of this visit they see course details without being asked again
                                setMessages((p) => p.filter((x) => x.id !== m.id));
                                void send(`Please show me the details of ${m.courseTitle ?? 'this course'}.`, { auto: true });
                              }
                            : undefined
                      }
                      onDone={(first, refId, offer) => {
                        setVisitor((v) => ({ ...v, name: first, hasLead: true }));
                        const thanks = m.variant === 'unavailable' ? thanksUnavailable(first, refId, m.exam) : m.variant === 'course' ? thanksCourse(first, m.courseTitle ?? 'this course') : thanksMessage(first, refId, offer);
                        setMessages((p) => [...p.filter((x) => x.id !== m.id), { id: uid(), role: 'assistant', kind: 'lead-done', content: thanks, refId }]);
                        if (m.variant === 'unavailable') releaseAfterForm();
                        if (m.variant === 'course') void send(`I have shared my details. Please show me the details of ${m.courseTitle ?? 'this course'}.`, { auto: true });
                      }}
                    />
                  </div>
                )}
                {m.cards?.map((c) => (c.kind === 'course' ? <div key={c.slug} className="w-[92%]"><CourseCardView card={c} /></div> : null))}
                {m.choices && m.choices.length > 0 && (
                  <div className="mt-2 flex max-w-[94%] flex-wrap gap-2">
                    {m.choices.map((c) => (
                      <button key={c.label} type="button" disabled={sending} onClick={() => send(c.message)} className="rounded-full border border-[#E8C9CA] bg-white px-3 py-1.5 text-left text-xs font-semibold text-[#C12223] transition hover:bg-[#FDEAE9] disabled:opacity-50">
                        {c.label}
                      </button>
                    ))}
                  </div>
                )}
                {m.role === 'assistant' && m.serverId && !m.kind && (
                  <div className="mt-1 flex items-center gap-1 pl-1 text-[#a99fa3]">
                    <button type="button" onClick={() => vote(m, 1)} aria-label="Helpful" className={`rounded p-1 transition hover:text-[#1c7a3a] ${m.feedback === 1 ? 'text-[#1c7a3a]' : ''}`}>
                      <ThumbsUp className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => vote(m, -1)} aria-label="Not helpful" className={`rounded p-1 transition hover:text-[#C12223] ${m.feedback === -1 ? 'text-[#C12223]' : ''}`}>
                      <ThumbsDown className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}

            {sending && (
              <div className="flex flex-col items-start gap-1">
                <div className="flex items-center gap-1 rounded-2xl rounded-bl-sm border border-[#F3DCDD] bg-white px-4 py-3" aria-label="Typing">
                  {[0, 150, 300].map((d) => (
                    <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#C12223]/60" style={{ animationDelay: `${d}ms` }} />
                  ))}
                </div>
                {status && <p className="pl-1 text-[11px] text-[#9a9396]">{status}</p>}
              </div>
            )}

            {showStarters && (
              <div className="flex flex-wrap gap-2 pt-1">
                {STARTERS.map((s) => (
                  <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-[#E8C9CA] bg-white px-3 py-1.5 text-xs font-semibold text-[#C12223] transition hover:bg-[#FDEAE9]">
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-[#F3DCDD] bg-white px-3 pb-3 pt-2.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
              className="flex items-end gap-2"
            >
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send(input);
                  }
                }}
                rows={1}
                maxLength={1000}
                placeholder="Type your question…"
                aria-label="Your message"
                className="max-h-28 min-h-[2.5rem] flex-1 resize-none rounded-xl border border-[#F3DCDD] bg-[#FFF9F8] px-3 py-2 text-[13.5px] text-[#1F1A1C] placeholder:text-[#a99fa3] focus:border-[#C12223] focus:outline-none focus:ring-2 focus:ring-[#C12223]/15"
              />
              <button type="submit" disabled={sending || !input.trim()} aria-label="Send message" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#C12223] text-white transition hover:bg-[#A91C1D] disabled:cursor-not-allowed disabled:opacity-40">
                <Send className="h-4 w-4" />
              </button>
            </form>
            <div className="mt-2 flex items-center justify-between text-[10.5px] text-[#9a9396]">
              <span>AI-powered. Chats are saved to improve our service.</span>
              <a href={helplineHref} className="flex items-center gap-1 font-semibold text-[#C12223]">
                <Phone className="h-3 w-3" /> {helpline}
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
