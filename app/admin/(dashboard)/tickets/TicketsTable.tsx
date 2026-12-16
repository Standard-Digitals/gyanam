'use client';
import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import FilterPopover from '../_components/FilterPopover';
import FilterSelect from '../_components/FilterSelect';
import DateRangeFields from '../_components/DateRangeFields';
import { downloadCsv } from '../_components/exportCsv';

interface Ticket {
  id: string;
  ticketNumber: string;
  studentName: string;
  phone: string;
  category: string;
  urgency: string;
  description: string;
  status: string;
  userId: string | null;
  subject: string | null;
  facultyReply: string | null;
  repliedAt: string | null;
  addToKnowledge: boolean;
  createdAt: string;
}

const STATUS_OPTIONS = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'];
const URGENCY_OPTIONS = ['Low', 'Normal', 'High', 'Urgent'];

const STATUS_COLORS: Record<string, string> = {
  OPEN: 'bg-[#FBF0DF] text-[#B4590A]',
  IN_PROGRESS: 'bg-blue-100 text-blue-800',
  RESOLVED: 'bg-[#E7F5EE] text-[#127A52]',
  CLOSED: 'bg-[#F3EBEA] text-[#8A7A7B]',
};

const STATUS_DOTS: Record<string, string> = {
  OPEN: 'bg-[#B4590A]',
  IN_PROGRESS: 'bg-blue-500',
  RESOLVED: 'bg-[#127A52]',
  CLOSED: 'bg-[#B7A9A9]',
};

const URGENCY_COLORS: Record<string, string> = {
  Low: 'text-gray-500',
  Normal: 'text-blue-600',
  High: 'text-amber-600',
  Urgent: 'text-red-600',
};

export default function TicketsTable({ tickets: initialTickets }: { tickets: Ticket[] }) {
  const [tickets, setTickets] = useState(initialTickets);
  const [statusFilter, setStatusFilter] = useState('');
  const [urgencyFilter, setUrgencyFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const activeCount = (statusFilter ? 1 : 0) + (urgencyFilter ? 1 : 0) + (categoryFilter ? 1 : 0) + (dateFrom || dateTo ? 1 : 0);

  const categoryOptions = useMemo(() => [...new Set(tickets.map((t) => t.category))].sort(), [tickets]);

  const filteredTickets = useMemo(() => {
    return tickets.filter((t) => {
      if (statusFilter && t.status !== statusFilter) return false;
      if (urgencyFilter && t.urgency !== urgencyFilter) return false;
      if (categoryFilter && t.category !== categoryFilter) return false;
      const day = t.createdAt.slice(0, 10);
      if (dateFrom && day < dateFrom) return false;
      if (dateTo && day > dateTo) return false;
      return true;
    });
  }, [tickets, statusFilter, urgencyFilter, categoryFilter, dateFrom, dateTo]);

  const clearFilters = () => {
    setStatusFilter('');
    setUrgencyFilter('');
    setCategoryFilter('');
    setDateFrom('');
    setDateTo('');
  };

  const handleExport = () => {
    downloadCsv(
      'support-tickets.csv',
      ['Ticket #', 'Student', 'Phone', 'Category', 'Urgency', 'Status', 'Description', 'Date'],
      filteredTickets.map((t) => [t.ticketNumber, t.studentName, t.phone, t.category, t.urgency, t.status, t.description, new Date(t.createdAt).toLocaleString()])
    );
  };

  // Faculty reply box (student doubts from the AI Mentor chat): draft text and the "add to the
  // mentor's knowledge" tick per ticket, plus which ticket is mid-send and what the last send said.
  const [drafts, setDrafts] = useState<Record<string, { text: string; knowledge: boolean }>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Record<string, string>>({});

  const handleReply = async (ticket: Ticket) => {
    const draft = drafts[ticket.id] ?? { text: '', knowledge: ticket.addToKnowledge };
    if (!draft.text.trim()) {
      setNotice((n) => ({ ...n, [ticket.id]: 'Write a reply first.' }));
      return;
    }
    setSendingId(ticket.id);
    setNotice((n) => ({ ...n, [ticket.id]: '' }));
    try {
      const res = await fetch(`/api/admin/tickets/${ticket.id}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reply: draft.text, addToKnowledge: draft.knowledge }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice((n) => ({ ...n, [ticket.id]: data.error ?? 'Could not send the reply.' }));
        return;
      }
      setTickets((prev) =>
        prev.map((t) =>
          t.id === ticket.id
            ? { ...t, status: data.ticket.status, facultyReply: data.ticket.facultyReply, repliedAt: data.ticket.repliedAt, addToKnowledge: data.ticket.addToKnowledge }
            : t
        )
      );
      setDrafts((d) => ({ ...d, [ticket.id]: { text: '', knowledge: draft.knowledge } }));
      setNotice((n) => ({
        ...n,
        [ticket.id]:
          (data.delivered ? 'Sent — the student will see it in their Gyanmitra chat.' : 'Saved, but this ticket is not linked to a student account, so it could not be delivered to a chat.') +
          (data.learned ? ' Added to the mentor’s knowledge — you can edit it under Knowledge.' : ''),
      }));
    } catch {
      setNotice((n) => ({ ...n, [ticket.id]: 'Network error — try again.' }));
    } finally {
      setSendingId(null);
    }
  };

  const handleStatusChange = async (id: string, status: string) => {
    setTickets((prev) => prev.map((t) => (t.id === id ? { ...t, status } : t)));
    try {
      await fetch(`/api/admin/tickets/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
    } catch (err) {
      console.error('Failed to update ticket status', err);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-end gap-2">
        <FilterPopover activeCount={activeCount} onClear={clearFilters}>
          <FilterSelect
            label="Status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[{ label: 'All statuses', value: '' }, ...STATUS_OPTIONS.map((s) => ({ label: s.replace('_', ' '), value: s }))]}
          />
          <FilterSelect
            label="Urgency"
            value={urgencyFilter}
            onChange={setUrgencyFilter}
            options={[{ label: 'All urgencies', value: '' }, ...URGENCY_OPTIONS.map((s) => ({ label: s, value: s }))]}
          />
          <FilterSelect
            label="Category"
            value={categoryFilter}
            onChange={setCategoryFilter}
            options={[{ label: 'All categories', value: '' }, ...categoryOptions.map((c) => ({ label: c, value: c }))]}
          />
          <DateRangeFields from={dateFrom} to={dateTo} onFromChange={setDateFrom} onToChange={setDateTo} />
        </FilterPopover>
        <button onClick={handleExport} className="flex items-center gap-2 px-3.5 py-2 bg-white border border-[#F3DCDD] rounded-xl text-xs font-bold text-[#1F1A1C] cursor-pointer">
          <Download size={13} strokeWidth={2.25} />
          Export
        </button>
      </div>

      <div className="space-y-3">
        {filteredTickets.map((ticket) => (
          <div key={ticket.id} className="relative bg-white p-4 pl-5 rounded-2xl border border-[#F3DCDD] shadow-sm space-y-2 overflow-hidden hover:shadow-md transition-shadow">
            <span className={`absolute left-0 top-0 bottom-0 w-1 ${STATUS_DOTS[ticket.status] ?? 'bg-gray-300'}`} />
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-black text-[#C12223] text-sm font-plexmono">{ticket.ticketNumber}</span>
                  <span className={`text-[10px] font-black uppercase ${URGENCY_COLORS[ticket.urgency] ?? 'text-gray-500'}`}>{ticket.urgency}</span>
                </div>
                <p className="font-bold text-sm text-[#1F1A1C] mt-0.5">{ticket.studentName} · {ticket.phone}</p>
                <p className="text-xs text-[#888888]">{ticket.category} · {new Date(ticket.createdAt).toLocaleString()}</p>
              </div>
              <span className="relative inline-block shrink-0">
                <span className={`absolute left-2.5 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full pointer-events-none ${STATUS_DOTS[ticket.status] ?? 'bg-gray-400'}`} />
                <select
                  value={ticket.status}
                  onChange={(e) => handleStatusChange(ticket.id, e.target.value)}
                  className={`pl-6 pr-2.5 py-1 rounded-lg text-xs font-bold border-0 outline-none cursor-pointer ${STATUS_COLORS[ticket.status]}`}
                >
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s} value={s}>{s.replace('_', ' ')}</option>
                  ))}
                </select>
              </span>
            </div>
            <p className="text-xs text-[#555555] bg-[#FFF5F5] p-3 rounded-xl border border-[#F3DCDD] whitespace-pre-line">{ticket.description}</p>

            {(ticket.category.startsWith('Doubt') || ticket.category.startsWith('Decision')) && (
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {ticket.subject && <span className="px-2 py-0.5 rounded-full bg-[#F3EBEA] text-[#8A7A7B] font-bold">{ticket.subject}</span>}
                  <span className={ticket.userId ? 'text-[#127A52] font-bold' : 'text-[#B4590A] font-bold'}>
                    {ticket.userId ? 'Linked to a student account — your reply goes to their chat' : 'Not linked to a student account — a reply can’t reach their chat'}
                  </span>
                </div>

                {ticket.facultyReply && (
                  <div className="text-xs bg-[#E7F5EE] border border-[#BFE3D0] rounded-xl p-3">
                    <p className="font-black text-[#127A52] mb-1">
                      Replied{ticket.repliedAt ? ` · ${new Date(ticket.repliedAt).toLocaleString()}` : ''}
                      {ticket.addToKnowledge ? ' · approved for the mentor’s knowledge' : ''}
                    </p>
                    <p className="text-[#1F1A1C] whitespace-pre-line">{ticket.facultyReply}</p>
                  </div>
                )}

                <textarea
                  value={drafts[ticket.id]?.text ?? ''}
                  onChange={(e) => setDrafts((d) => ({ ...d, [ticket.id]: { text: e.target.value, knowledge: d[ticket.id]?.knowledge ?? ticket.addToKnowledge } }))}
                  rows={3}
                  maxLength={4000}
                  placeholder={ticket.facultyReply ? 'Write a follow-up reply…' : 'Write your reply to the student…'}
                  className="w-full text-xs p-3 rounded-xl border border-[#F3DCDD] outline-none focus:border-[#C12223] resize-y"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-[11px] text-[#555555] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={drafts[ticket.id]?.knowledge ?? ticket.addToKnowledge}
                      onChange={(e) => setDrafts((d) => ({ ...d, [ticket.id]: { text: d[ticket.id]?.text ?? '', knowledge: e.target.checked } }))}
                    />
                    Add this answer to the mentor’s knowledge
                  </label>
                  <button
                    onClick={() => handleReply(ticket)}
                    disabled={sendingId === ticket.id}
                    className="px-4 py-1.5 rounded-xl bg-[#C12223] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    {sendingId === ticket.id ? 'Sending…' : ticket.facultyReply ? 'Send another reply' : 'Send reply'}
                  </button>
                </div>
                {notice[ticket.id] && <p className="text-[11px] text-[#555555]">{notice[ticket.id]}</p>}
              </div>
            )}
          </div>
        ))}
        {filteredTickets.length === 0 && (
          <div className="bg-white p-8 rounded-2xl border border-[#F3DCDD] shadow-sm text-center text-sm text-[#888888]">
            {activeCount > 0 ? 'No tickets match these filters.' : 'No support tickets yet.'}
          </div>
        )}
      </div>
    </div>
  );
}
