'use client';
import { useState } from 'react';

interface Entry {
  id: string;
  question: string;
  answer: string;
  subject: string | null;
  kind: string;
  active: boolean;
  useCount: number;
  fromTicket: boolean;
  createdAt: string;
}

type Kind = 'doubt' | 'decision' | 'faq';

const KIND_LABELS: Record<string, string> = { doubt: 'Subject doubt', decision: 'Decision', faq: 'Institute FAQ' };
const EMPTY_FORM = { question: '', answer: '', subject: '', kind: 'faq' as Kind };

export default function KnowledgeManager({ entries: initialEntries }: { entries: Entry[] }) {
  const [entries, setEntries] = useState(initialEntries);
  const [form, setForm] = useState(EMPTY_FORM);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ question: '', answer: '', subject: '', kind: 'doubt' as Kind });
  const [busyId, setBusyId] = useState<string | null>(null);

  const fail = async (res: Response) => {
    const data = await res.json().catch(() => ({}));
    setError(data.error ?? 'Something went wrong — try again.');
  };

  const handleAdd = async () => {
    setError(null);
    setAdding(true);
    try {
      const res = await fetch('/api/admin/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, subject: form.subject || undefined }),
      });
      if (!res.ok) return fail(res);
      const data = await res.json();
      setEntries((prev) => [
        { id: data.id, question: form.question.trim(), answer: form.answer.trim(), subject: form.subject.trim() || null, kind: form.kind, active: true, useCount: 0, fromTicket: false, createdAt: new Date().toISOString() },
        ...prev,
      ]);
      setForm(EMPTY_FORM);
    } catch {
      setError('Network error — try again.');
    } finally {
      setAdding(false);
    }
  };

  const patch = async (id: string, body: Record<string, unknown>) => {
    setError(null);
    setBusyId(id);
    try {
      const res = await fetch(`/api/admin/knowledge/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) {
        await fail(res);
        return false;
      }
      return true;
    } catch {
      setError('Network error — try again.');
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const toggleActive = async (entry: Entry) => {
    if (await patch(entry.id, { active: !entry.active })) {
      setEntries((prev) => prev.map((e) => (e.id === entry.id ? { ...e, active: !e.active } : e)));
    }
  };

  const startEdit = (entry: Entry) => {
    setEditingId(entry.id);
    setEditForm({ question: entry.question, answer: entry.answer, subject: entry.subject ?? '', kind: entry.kind as Kind });
  };

  const saveEdit = async (id: string) => {
    if (await patch(id, { question: editForm.question, answer: editForm.answer, subject: editForm.subject || null, kind: editForm.kind })) {
      setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, question: editForm.question.trim(), answer: editForm.answer.trim(), subject: editForm.subject.trim() || null, kind: editForm.kind } : e)));
      setEditingId(null);
    }
  };

  const remove = async (entry: Entry) => {
    if (!confirm('Delete this answer permanently? The mentor will stop using it. (Use “Turn off” instead to keep it but stop using it.)')) return;
    setError(null);
    setBusyId(entry.id);
    try {
      const res = await fetch(`/api/admin/knowledge/${entry.id}`, { method: 'DELETE' });
      if (!res.ok) return fail(res);
      setEntries((prev) => prev.filter((e) => e.id !== entry.id));
    } catch {
      setError('Network error — try again.');
    } finally {
      setBusyId(null);
    }
  };

  const inputClass = 'w-full text-xs p-3 rounded-xl border border-[#F3DCDD] outline-none focus:border-[#C12223]';

  return (
    <div className="space-y-5">
      <div className="bg-white p-4 rounded-2xl border border-[#F3DCDD] shadow-sm space-y-3">
        <p className="font-bold text-sm text-[#1F1A1C]">Add an answer</p>
        <p className="text-[11px] text-[#888888]">
          For things students ask that you already know the answer to — like how two batches differ, or which suits which kind of student. Gyanmitra will use it, and tell the student it is what the team confirmed.
        </p>
        <textarea value={form.question} onChange={(e) => setForm({ ...form, question: e.target.value })} rows={2} maxLength={1000} placeholder="The question, the way a student would ask it" className={inputClass} />
        <textarea value={form.answer} onChange={(e) => setForm({ ...form, answer: e.target.value })} rows={4} maxLength={4000} placeholder="The answer" className={inputClass} />
        <div className="flex flex-wrap items-center gap-2">
          <input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} maxLength={60} placeholder="Subject (optional)" className={`${inputClass} !w-48`} />
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Kind })} className={`${inputClass} !w-44`}>
            <option value="faq">Institute FAQ</option>
            <option value="decision">Decision (batch, course…)</option>
            <option value="doubt">Subject doubt</option>
          </select>
          <button onClick={handleAdd} disabled={adding || !form.question.trim() || !form.answer.trim()} className="ml-auto px-4 py-2 rounded-xl bg-[#C12223] text-white text-xs font-bold cursor-pointer disabled:opacity-50">
            {adding ? 'Adding…' : 'Add answer'}
          </button>
        </div>
      </div>

      {error && <p className="text-xs font-bold text-red-600">{error}</p>}

      <div className="space-y-3">
        {entries.map((entry) => (
          <div key={entry.id} className={`bg-white p-4 rounded-2xl border shadow-sm space-y-2 ${entry.active ? 'border-[#F3DCDD]' : 'border-[#E5E5E5] opacity-70'}`}>
            {editingId === entry.id ? (
              <div className="space-y-2">
                <textarea value={editForm.question} onChange={(e) => setEditForm({ ...editForm, question: e.target.value })} rows={2} maxLength={1000} className={inputClass} />
                <textarea value={editForm.answer} onChange={(e) => setEditForm({ ...editForm, answer: e.target.value })} rows={4} maxLength={4000} className={inputClass} />
                <div className="flex flex-wrap items-center gap-2">
                  <input value={editForm.subject} onChange={(e) => setEditForm({ ...editForm, subject: e.target.value })} maxLength={60} placeholder="Subject (optional)" className={`${inputClass} !w-48`} />
                  <select value={editForm.kind} onChange={(e) => setEditForm({ ...editForm, kind: e.target.value as Kind })} className={`${inputClass} !w-44`}>
                    <option value="faq">Institute FAQ</option>
                    <option value="decision">Decision (batch, course…)</option>
                    <option value="doubt">Subject doubt</option>
                  </select>
                  <div className="ml-auto flex gap-2">
                    <button onClick={() => setEditingId(null)} className="px-3 py-1.5 rounded-xl border border-[#F3DCDD] text-xs font-bold cursor-pointer">Cancel</button>
                    <button onClick={() => saveEdit(entry.id)} disabled={busyId === entry.id} className="px-4 py-1.5 rounded-xl bg-[#C12223] text-white text-xs font-bold cursor-pointer disabled:opacity-60">
                      {busyId === entry.id ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold">
                  <span className="px-2 py-0.5 rounded-full bg-[#F3EBEA] text-[#8A7A7B]">{KIND_LABELS[entry.kind] ?? entry.kind}</span>
                  {entry.subject && <span className="px-2 py-0.5 rounded-full bg-[#F3EBEA] text-[#8A7A7B]">{entry.subject}</span>}
                  <span className="text-[#888888]">{entry.fromTicket ? 'From a ticket' : 'Added here'} · used {entry.useCount}×</span>
                  {!entry.active && <span className="px-2 py-0.5 rounded-full bg-[#FBF0DF] text-[#B4590A]">Turned off</span>}
                </div>
                <p className="font-bold text-sm text-[#1F1A1C]">{entry.question}</p>
                <p className="text-xs text-[#555555] bg-[#FFF5F5] p-3 rounded-xl border border-[#F3DCDD] whitespace-pre-line">{entry.answer}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button onClick={() => startEdit(entry)} className="px-3 py-1.5 rounded-xl border border-[#F3DCDD] text-xs font-bold cursor-pointer">Edit</button>
                  <button onClick={() => toggleActive(entry)} disabled={busyId === entry.id} className="px-3 py-1.5 rounded-xl border border-[#F3DCDD] text-xs font-bold cursor-pointer disabled:opacity-60">
                    {entry.active ? 'Turn off' : 'Turn on'}
                  </button>
                  <button onClick={() => remove(entry)} disabled={busyId === entry.id} className="px-3 py-1.5 rounded-xl border border-red-200 text-red-600 text-xs font-bold cursor-pointer disabled:opacity-60">Delete</button>
                </div>
              </>
            )}
          </div>
        ))}
        {entries.length === 0 && (
          <div className="bg-white p-8 rounded-2xl border border-[#F3DCDD] shadow-sm text-center text-sm text-[#888888]">
            Nothing here yet. Answers appear when you tick “Add to the mentor’s knowledge” on a ticket reply, or add one above.
          </div>
        )}
      </div>
    </div>
  );
}
