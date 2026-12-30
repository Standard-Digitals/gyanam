'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { RotateCcw, Send, Sparkles, Target } from 'lucide-react';
import { parseSseBuffer } from '@/lib/assistant/sse';
import { OnboardingFlow } from './OnboardingFlow';

/**
 * The chat tab of the student's mentor, on the new study mentor (Claude). It lives inside the dashboard widget, next to the
 * Plan, Test, Mistakes, Progress and Courses tabs, which are unchanged.
 */

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** A teacher's reply to a doubt, drawn as its own card. */
  kind?: 'chat' | 'faculty';
  serverId?: string;
  /** Buttons under this reply (for example the courses a plan can be made for). They go away once the student answers. */
  choices?: { label: string; message: string }[];
}

/** A message the chat sends for the student (a button they tapped). The server sees the tag; the screen does not. */
const AUTO_PREFIX = '[auto] ';
const withoutTag = (content: string) => content.replace(/^\[(?:auto|quick)\]\s*/, '');

const STARTERS = ['What should I study today?', 'How am I doing?', 'Show my recent mistakes', 'Give me a practice question', 'Current affairs today', 'Which tests can I take?', 'I have a doubt'];

/** Site pages the mentor may point to, shown as links. */
const SITE_PATH = /(\/(?:current-affairs|daily-quiz|dashboard|study-material|downloads|courses)[A-Za-z0-9/_-]*)/g;

function withLinks(text: string) {
  return text.split(SITE_PATH).map((part, i) =>
    i % 2 === 1 ? (
      <Link key={i} href={part.replace(/[-_/]+$/, '')} className="font-semibold text-[#C12223] underline underline-offset-2">
        {part.replace(/[-_/]+$/, '')}
      </Link>
    ) : (
      part
    )
  );
}
const TEACHER_POLL_MS = 30000;
const uid = () => Math.random().toString(36).slice(2);

/** A teacher's reply carries its ticket number on the first line as "[GY-TK-123456]". */
function splitFaculty(content: string): { ticket: string | null; body: string } {
  const match = content.match(/^\[(GY-TK-\d+)\]\n([\s\S]*)$/);
  return match ? { ticket: match[1], body: match[2] } : { ticket: null, body: content };
}

const isFaculty = (content: string) => /^\[GY-TK-\d+\]\n/.test(content);

export function StudentChat({ pending, onPendingHandled }: { pending?: string | null; onPendingHandled?: () => void }) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [needsExamSetup, setNeedsExamSetup] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const fromServer = (m: { id: string; role: 'user' | 'assistant'; content: string }): Msg => ({ id: m.id, serverId: m.id, role: m.role, content: m.content, kind: isFaculty(m.content) ? 'faculty' : 'chat' });

  useEffect(() => {
    fetch('/api/assistant/student/chat')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { conversationId: string | null; messages: { id: string; role: 'user' | 'assistant'; content: string }[]; needsExamSetup?: boolean } | null) => {
        if (d) {
          setConversationId(d.conversationId);
          setMessages((d.messages ?? []).map(fromServer));
          setNeedsExamSetup(Boolean(d.needsExamSetup));
        }
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A teacher answers from the admin panel in their own time, so now and then look for a reply that has arrived while this is open.
  useEffect(() => {
    if (!loaded || !conversationId) return;
    const timer = setInterval(() => {
      fetch(`/api/assistant/student/chat?conversationId=${encodeURIComponent(conversationId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { messages?: { id: string; role: 'user' | 'assistant'; content: string }[] } | null) => {
          const incoming = (d?.messages ?? []).filter((m) => isFaculty(m.content));
          if (incoming.length === 0) return;
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.serverId ?? m.id));
            const fresh = incoming.filter((m) => !seen.has(m.id)).map(fromServer);
            return fresh.length > 0 ? [...prev, ...fresh] : prev;
          });
        })
        .catch(() => undefined);
    }, TEACHER_POLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, conversationId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, sending, status, showForm]);

  const patchLast = useCallback((fn: (m: Msg) => Msg) => {
    setMessages((prev) => {
      if (prev.length === 0) return prev;
      const copy = [...prev];
      copy[copy.length - 1] = fn(copy[copy.length - 1]);
      return copy;
    });
  }, []);

  const send = useCallback(
    async (raw: string, opts?: { auto?: boolean; label?: string }) => {
      const text = raw.trim();
      if (!text || sending) return;
      setError(null);
      setInput('');
      setMessages((p) => [...p.map((m) => (m.choices ? { ...m, choices: undefined } : m)), { id: uid(), role: 'user', content: opts?.label ?? text }]);
      setSending(true);
      setStatus('');
      let started = false;
      let tailStarted = false;
      try {
        const res = await fetch('/api/assistant/student/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: opts?.auto ? AUTO_PREFIX + text : text, conversationId }),
        });
        if (!res.ok || !res.body) {
          const data = await res.json().catch(() => ({}));
          setError(data.error || 'The mentor is not working right now. Please try again in a little while.');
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
            } else if (event.type === 'status') {
              setStatus(event.label);
            } else if (event.type === 'text') {
              setStatus('');
              if (event.part === 'tail') {
                // The closing question is its own message.
                if (!tailStarted) {
                  tailStarted = true;
                  setMessages((p) => [...p, { id: uid(), role: 'assistant', content: event.delta }]);
                } else {
                  patchLast((m) => ({ ...m, content: m.content + event.delta }));
                }
              } else if (!started) {
                started = true;
                setMessages((p) => [...p, { id: uid(), role: 'assistant', content: event.delta }]);
              } else {
                patchLast((m) => ({ ...m, content: m.content + event.delta }));
              }
            } else if (event.type === 'choices') {
              patchLast((m) => (m.role === 'assistant' ? { ...m, choices: event.choices } : m));
            } else if (event.type === 'done') {
              patchLast((m) => ({ ...m, serverId: event.messageId }));
            } else if (event.type === 'error') {
              setError(event.message);
            }
          }
        }
      } catch {
        setError('I lost the connection for a moment. Please try again.');
      } finally {
        setSending(false);
        setStatus('');
      }
    },
    [conversationId, patchLast, sending]
  );

  // A request made elsewhere in the widget (for example "talk to a counsellor" in My Plan).
  useEffect(() => {
    if (pending && loaded && !sending) {
      onPendingHandled?.();
      void send(pending);
    }
  }, [pending, loaded, sending, send, onPendingHandled]);

  const newConversation = () => {
    if (!confirm('Start a new conversation? Your earlier chat stays saved.')) return;
    setMessages([]);
    setConversationId(null);
    setError(null);
  };

  if (showForm) {
    return (
      <OnboardingFlow
        initialStage="group"
        onClose={() => setShowForm(false)}
        onDone={() => {
          // The form has saved their exam and date. The mentor reads them from there and takes it from here.
          setShowForm(false);
          setNeedsExamSetup(false);
          void send('I have just set up my exam preparation. Please help me get started.', { auto: true });
        }}
      />
    );
  }

  return (
    <>
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-3 bg-[#FFF5F5]">
        {messages.length > 0 && (
          <div className="flex justify-end">
            <button onClick={newConversation} className="flex items-center gap-1 text-[10px] font-bold text-[#888888] hover:text-[#1F1A1C] cursor-pointer" title="Start a new conversation">
              <RotateCcw className="w-3 h-3" /> New conversation
            </button>
          </div>
        )}
        {messages.length === 0 && loaded && (
          <div className="text-center py-8">
            <Sparkles className="w-8 h-8 text-[#D9B4B5] mx-auto mb-2" />
            <p className="text-xs text-[#888888] max-w-[280px] mx-auto">Ask what to study today, how you are doing, go through your mistakes, try a practice question, catch up on current affairs, or send a doubt to a teacher.</p>
          </div>
        )}
        {messages.map((m) => {
          if (m.kind === 'faculty') {
            const { ticket, body } = splitFaculty(m.content);
            return (
              <div key={m.id} className="flex justify-start">
                <div className="max-w-[85%] rounded-2xl rounded-bl-sm border border-[#BFE3D0] bg-[#F1FAF5] px-3.5 py-2.5 text-xs leading-relaxed text-[#1F1A1C]">
                  <p className="mb-1 text-[10px] font-black uppercase tracking-wide text-[#127A52]">Reply from your teacher{ticket ? ` · ${ticket}` : ''}</p>
                  <p className="whitespace-pre-line">{body}</p>
                </div>
              </div>
            );
          }
          return (
            <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
              <div
                className={`max-w-[85%] whitespace-pre-line px-3.5 py-2.5 rounded-2xl text-xs leading-relaxed ${
                  m.role === 'user' ? 'bg-[#C12223] text-white rounded-br-sm' : 'bg-white border border-[#F3DCDD] text-[#1F1A1C] rounded-bl-sm'
                }`}
              >
                {m.role === 'assistant' ? withLinks(m.content) : withoutTag(m.content)}
              </div>
              {m.choices && m.choices.length > 0 && (
                <div className="mt-2 flex max-w-[85%] flex-wrap gap-1.5">
                  {m.choices.map((c) => (
                    <button key={c.label} type="button" disabled={sending} onClick={() => send(c.message, { auto: true, label: c.label })} className="rounded-full border border-[#E8C9CA] bg-white px-3 py-1.5 text-left text-[11px] font-bold text-[#C12223] hover:bg-[#FFF5F5] disabled:opacity-50 cursor-pointer">
                      {c.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {sending && (
          <div className="flex justify-start">
            <div className="bg-white border border-[#F3DCDD] px-3.5 py-2.5 rounded-2xl rounded-bl-sm text-xs text-[#888888]">{status || 'Typing...'}</div>
          </div>
        )}
      </div>

      {loaded && !sending && messages.length === 0 && (
        <div className="px-4 sm:px-6 pb-2 flex flex-wrap gap-1.5 shrink-0">
          {STARTERS.map((s) => (
            <button key={s} onClick={() => send(s)} className="px-3 py-1.5 bg-white border border-[#F3DCDD] rounded-full text-[11px] font-bold text-[#C12223] hover:bg-[#FFF5F5] cursor-pointer">
              {s}
            </button>
          ))}
        </div>
      )}

      {needsExamSetup && (
        <div className="px-4 sm:px-6 pb-2 shrink-0">
          <button
            onClick={() => setShowForm(true)}
            className="flex items-center gap-2 w-full justify-center px-3.5 py-2 bg-[#FDEAE9] text-[#C12223] font-bold text-xs rounded-xl hover:bg-[#F3DCDD] transition cursor-pointer"
          >
            <Target className="w-3.5 h-3.5" />
            Set up my exam preparation
          </button>
        </div>
      )}

      {error && <p className="px-4 sm:px-6 pb-1 text-[11px] font-semibold text-red-600 shrink-0">{error}</p>}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
        className="flex items-center gap-2 p-3 sm:p-4 border-t border-[#F3DCDD] shrink-0"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={1000}
          placeholder="Ask a doubt, check your progress, or tell me what is blocking you..."
          className="flex-1 px-3.5 py-2.5 bg-[#FFF5F5] border border-[#F3DCDD] rounded-xl text-xs font-semibold outline-none focus:border-[#C12223]"
        />
        <button type="submit" disabled={sending || !input.trim()} className="w-9 h-9 shrink-0 flex items-center justify-center bg-[#C12223] text-white rounded-xl disabled:opacity-40 cursor-pointer" aria-label="Send">
          <Send className="w-4 h-4" />
        </button>
      </form>
    </>
  );
}
