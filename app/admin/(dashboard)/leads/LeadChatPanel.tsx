'use client';
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { formatIst } from '@/lib/assistant/capture';

interface Chat {
  lines: { role: 'visitor' | 'assistant'; text: string; at: string }[];
  visits: number | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  aiSummary: string | null;
  aiInterest: string | null;
  aiSummaryAt: string | null;
}

export const INTEREST_STYLE: Record<string, string> = {
  HOT: 'bg-[#FDEAE9] text-[#C12223]',
  WARM: 'bg-[#FBF0DF] text-[#B4590A]',
  COLD: 'bg-[#EEF2F7] text-[#4A5A70]',
};

/** The chat a lead had with the website assistant, with the counsellor's note written from it. */
export default function LeadChatPanel({ leadId, name, onClose, onInterest }: { leadId: string; name: string; onClose: () => void; onInterest: (id: string, interest: string) => void }) {
  const [chat, setChat] = useState<Chat | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/leads/${leadId}/chat`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Could not load the chat.'))))
      .then((d: { chat: Chat | null }) => !cancelled && setChat(d.chat))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [leadId]);

  const writeNote = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/leads/${leadId}/chat`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not write the note.');
        return;
      }
      setChat((c) => (c ? { ...c, aiSummary: data.note, aiInterest: data.interest, aiSummaryAt: new Date().toISOString() } : c));
      onInterest(leadId, data.interest);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <aside className="flex h-full w-full max-w-md flex-col bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-[#F3DCDD] px-4 py-3">
          <div>
            <p className="text-sm font-bold text-[#1F1A1C]">{name}</p>
            <p className="text-[11px] text-[#888888]">Chat with the website assistant</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-[#8A7A7B] hover:text-[#1F1A1C]">
            <X size={16} />
          </button>
        </header>
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-[13px]">
          {error && <p className="rounded-lg bg-[#FDEAE9] px-3 py-2 text-[#C12223]">{error}</p>}
          {!chat && !error && <p className="text-[#888888]">Loading…</p>}
          {chat && (
            <>
              <section className="rounded-xl border border-[#F3DCDD] bg-[#FFF9F9] p-3">
                <div className="mb-1 flex items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#888888]">Note for the counsellor</span>
                  {chat.aiInterest && <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${INTEREST_STYLE[chat.aiInterest] ?? ''}`}>{chat.aiInterest}</span>}
                </div>
                {chat.aiSummary ? (
                  <p className="whitespace-pre-line text-[#1F1A1C]">{chat.aiSummary}</p>
                ) : (
                  <p className="text-[#888888]">No note yet. It is written automatically half an hour after the chat goes quiet.</p>
                )}
                {chat.lines.some((l) => l.role === 'visitor') && (
                  <button type="button" disabled={busy} onClick={writeNote} className="mt-2 rounded-lg border border-[#F3DCDD] bg-white px-2.5 py-1 text-xs font-bold text-[#C12223] disabled:opacity-50">
                    {busy ? 'Writing…' : chat.aiSummary ? 'Write it again' : 'Write the note now'}
                  </button>
                )}
              </section>
              <p className="text-[11px] text-[#888888]">
                {chat.visits !== null ? `${chat.visits} visit${chat.visits === 1 ? '' : 's'}` : 'Visits unknown'}
                {chat.firstSeenAt ? ` · first seen ${formatIst(new Date(chat.firstSeenAt))}` : ''}
                {chat.lastSeenAt ? ` · last seen ${formatIst(new Date(chat.lastSeenAt))}` : ''}
              </p>
              {chat.lines.length === 0 && <p className="text-[#888888]">The chat is no longer stored (chats are kept for 90 days).</p>}
              {chat.lines.map((l, i) => (
                <div key={i} className={l.role === 'visitor' ? 'flex flex-col items-end' : 'flex flex-col items-start'}>
                  <div className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-3 py-2 ${l.role === 'visitor' ? 'bg-[#C12223] text-white' : 'border border-[#F3DCDD] bg-white text-[#1F1A1C]'}`}>{l.text}</div>
                  <span className="mt-0.5 text-[10px] text-[#B7A9A9]">{formatIst(new Date(l.at))}</span>
                </div>
              ))}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
