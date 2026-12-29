'use client';
import { useMemo, useState } from 'react';
import { Download, MessageCircle, Phone } from 'lucide-react';
import { canContact, telLink, whatsappLink, whatsappMessage } from '@/lib/leadContact';
import { formatIst } from '@/lib/assistant/capture';
import { offerExpired } from '@/lib/offerDeadline';
import { AdminOptions } from './AdminOptions';
import LeadChatPanel, { INTEREST_STYLE } from './LeadChatPanel';
import FilterPopover from '../_components/FilterPopover';
import FilterSelect from '../_components/FilterSelect';
import DateRangeFields from '../_components/DateRangeFields';
import { downloadCsv } from '../_components/exportCsv';

interface Lead {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  targetExam: string | null;
  mode: string | null;
  message: string | null;
  source: string;
  status: string;
  assignedTo: string | null;
  /** A calendar day, YYYY-MM-DD. */
  nextFollowUpAt: string | null;
  consentChannels: string[];
  offerCode: string | null;
  offerPercent: number | null;
  /** When the code stops being honoured; null for a code taken before codes had a deadline. */
  offerExpiresAt: string | null;
  /** The course the visitor was looking at in the chat. */
  courseTitle: string | null;
  /** The lead unsubscribed from the follow-up emails. */
  emailOptOut: boolean;
  /** The lead came from a chat with the website assistant, so there is a chat to read. */
  hasChat: boolean;
  /** HOT, WARM or COLD, from the note written about their chat. */
  aiInterest: string | null;
  createdAt: string;
}

interface AdminOption {
  value: string;
  label: string;
  role: string;
}

const STATUS_OPTIONS = ['NEW', 'CONTACTED', 'CONVERTED', 'CLOSED'];
const SOURCE_OPTIONS = ['HERO_QUERY', 'CONTACT_FORM', 'MENTORSHIP', 'AI_MENTOR_CHAT', 'AI_ASSISTANT'];

const STATUS_COLORS: Record<string, string> = {
  NEW: 'bg-[#FBF0DF] text-[#B4590A]',
  CONTACTED: 'bg-blue-100 text-blue-800',
  CONVERTED: 'bg-[#E7F5EE] text-[#127A52]',
  CLOSED: 'bg-[#F3EBEA] text-[#8A7A7B]',
};

const STATUS_DOTS: Record<string, string> = {
  NEW: 'bg-[#B4590A]',
  CONTACTED: 'bg-blue-500',
  CONVERTED: 'bg-[#127A52]',
  CLOSED: 'bg-[#B7A9A9]',
};

/** Call and WhatsApp for one lead. A channel the lead did not agree to is shown switched off, with the reason on hover. */
function ContactButtons({ lead, counsellor }: { lead: Lead; counsellor: string | null }) {
  const tel = telLink(lead.phone);
  const wa = whatsappLink(lead.phone, whatsappMessage(lead, counsellor));
  if (!tel || !wa) return null; // not a mobile number we can dial
  const base = 'inline-flex h-6 w-6 items-center justify-center rounded-full border transition';
  const on = `${base} border-[#F3DCDD] bg-white text-[#C12223] hover:bg-[#FDEAE9]`;
  const off = `${base} cursor-not-allowed border-[#EEE] bg-[#F7F4F4] text-[#C9BFC0]`;
  return (
    <span className="mt-1 flex gap-1.5">
      {canContact(lead.consentChannels, 'call') ? (
        <a href={tel} className={on} aria-label={`Call ${lead.fullName}`} title="Call">
          <Phone size={12} strokeWidth={2.25} />
        </a>
      ) : (
        <span className={off} aria-disabled="true" title="They did not agree to calls">
          <Phone size={12} strokeWidth={2.25} />
        </span>
      )}
      {canContact(lead.consentChannels, 'whatsapp') ? (
        <a href={wa} target="_blank" rel="noopener noreferrer" className={on} aria-label={`WhatsApp ${lead.fullName}`} title="WhatsApp (the message can be edited before sending)">
          <MessageCircle size={12} strokeWidth={2.25} />
        </a>
      ) : (
        <span className={off} aria-disabled="true" title="They did not agree to WhatsApp">
          <MessageCircle size={12} strokeWidth={2.25} />
        </span>
      )}
    </span>
  );
}

const today = () => new Date().toISOString().slice(0, 10);
const isOpen = (l: Lead) => l.status === 'NEW' || l.status === 'CONTACTED';
/** A follow-up that is today or overdue on a lead that is still open. */
const isDue = (l: Lead) => isOpen(l) && l.nextFollowUpAt !== null && l.nextFollowUpAt <= today();

/** The assigned counsellor's name for the WhatsApp greeting, or nothing if all we have is an email address. */
function counsellorName(assignedTo: string | null, admins: AdminOption[]): string | null {
  const label = assignedTo ? admins.find((a) => a.value === assignedTo)?.label : null;
  return label && !label.includes('@') ? label : null;
}

export default function LeadsTable({ leads: initialLeads, admins }: { leads: Lead[]; admins: AdminOption[] }) {
  const [leads, setLeads] = useState(initialLeads);
  const [statusFilter, setStatusFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [examFilter, setExamFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [assignedFilter, setAssignedFilter] = useState('');
  const [followUpFilter, setFollowUpFilter] = useState('');
  const [chatOf, setChatOf] = useState<{ id: string; name: string } | null>(null);

  const activeCount = (statusFilter ? 1 : 0) + (sourceFilter ? 1 : 0) + (examFilter ? 1 : 0) + (dateFrom || dateTo ? 1 : 0) + (assignedFilter ? 1 : 0) + (followUpFilter ? 1 : 0);

  const examOptions = useMemo(
    () => [...new Set(leads.map((l) => l.targetExam).filter((e): e is string => Boolean(e)))].sort(),
    [leads]
  );

  const filteredLeads = useMemo(() => {
    return leads.filter((l) => {
      if (statusFilter && l.status !== statusFilter) return false;
      if (sourceFilter && l.source !== sourceFilter) return false;
      if (examFilter && l.targetExam !== examFilter) return false;
      if (assignedFilter === '__none' ? l.assignedTo !== null : assignedFilter ? l.assignedTo !== assignedFilter : false) return false;
      if (followUpFilter === 'due' && !isDue(l)) return false;
      if (followUpFilter === 'none' && l.nextFollowUpAt !== null) return false;
      const day = l.createdAt.slice(0, 10);
      if (dateFrom && day < dateFrom) return false;
      if (dateTo && day > dateTo) return false;
      return true;
    });
  }, [leads, statusFilter, sourceFilter, examFilter, dateFrom, dateTo, assignedFilter, followUpFilter]);

  const clearFilters = () => {
    setStatusFilter('');
    setSourceFilter('');
    setExamFilter('');
    setDateFrom('');
    setDateTo('');
    setAssignedFilter('');
    setFollowUpFilter('');
  };

  const handleExport = () => {
    downloadCsv(
      'leads.csv',
      ['Name', 'Phone', 'Email', 'Exam', 'Notes', 'Source', 'Status', 'Assigned to', 'Next follow-up', 'Agreed to contact by', 'Offer code', 'Offer valid till', 'Course', 'Date'],
      filteredLeads.map((l) => [l.fullName, l.phone, l.email ?? '', l.targetExam ?? '', l.message ?? '', l.source, l.status, l.assignedTo ?? '', l.nextFollowUpAt ?? '', l.consentChannels.join(' '), l.offerCode ?? '', l.offerExpiresAt ?? '', l.courseTitle ?? '', new Date(l.createdAt).toLocaleDateString()])
    );
  };

  const patchLead = async (id: string, patch: Partial<Pick<Lead, 'status' | 'assignedTo' | 'nextFollowUpAt'>>) => {
    setLeads((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    try {
      await fetch(`/api/admin/leads/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    } catch (err) {
      console.error('Failed to update lead', err);
    }
  };
  const handleStatusChange = (id: string, status: string) => patchLead(id, { status });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-end gap-2">
        <FilterPopover activeCount={activeCount} onClear={clearFilters}>
          <FilterSelect
            label="Status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[{ label: 'All statuses', value: '' }, ...STATUS_OPTIONS.map((s) => ({ label: s, value: s }))]}
          />
          <FilterSelect
            label="Source"
            value={sourceFilter}
            onChange={setSourceFilter}
            options={[{ label: 'All sources', value: '' }, ...SOURCE_OPTIONS.map((s) => ({ label: s.replace(/_/g, ' '), value: s }))]}
          />
          <FilterSelect
            label="Target Exam"
            value={examFilter}
            onChange={setExamFilter}
            options={[{ label: 'All exams', value: '' }, ...examOptions.map((e) => ({ label: e, value: e }))]}
          />
          <FilterSelect
            label="Assigned to"
            value={assignedFilter}
            onChange={setAssignedFilter}
            options={[{ label: 'Anyone', value: '' }, { label: 'Unassigned', value: '__none' }, ...admins.map((a) => ({ label: a.label, value: a.value }))]}
          />
          <FilterSelect
            label="Follow-up"
            value={followUpFilter}
            onChange={setFollowUpFilter}
            options={[{ label: 'Any', value: '' }, { label: 'Due today or overdue', value: 'due' }, { label: 'None set', value: 'none' }]}
          />
          <DateRangeFields from={dateFrom} to={dateTo} onFromChange={setDateFrom} onToChange={setDateTo} />
        </FilterPopover>
        <button onClick={handleExport} className="flex items-center gap-2 px-3.5 py-2 bg-white border border-[#F3DCDD] rounded-xl text-xs font-bold text-[#1F1A1C] cursor-pointer">
          <Download size={13} strokeWidth={2.25} />
          Export
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-[#F3DCDD] shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#F3DCDD] text-left text-[11px] uppercase text-[#888888] font-bold font-plexmono tracking-wide">
              <th className="px-3 py-3">Name</th>
              <th className="px-3 py-3">Phone</th>
              <th className="px-3 py-3">Notes</th>
              <th className="px-3 py-3">Source</th>
              <th className="px-3 py-3">Assigned to</th>
              <th className="px-3 py-3">Follow-up</th>
              <th className="px-3 py-3">Status</th>
            </tr>
          </thead>
          <tbody>
            {filteredLeads.map((lead) => (
              <tr key={lead.id} className="border-b border-[#F3DCDD] last:border-0 hover:bg-[#FFF9F9] transition-colors">
                <td className="px-3 py-3 font-semibold text-[#1F1A1C]">
                  {lead.fullName}
                  {(lead.courseTitle || lead.targetExam) && <span className="block text-[11px] font-normal text-[#888888]">{lead.courseTitle ?? lead.targetExam}</span>}
                  {lead.hasChat && (
                    <span className="mt-0.5 flex items-center gap-1.5">
                      <button type="button" onClick={() => setChatOf({ id: lead.id, name: lead.fullName })} className="text-[11px] font-bold text-[#C12223] underline-offset-2 hover:underline">
                        View chat
                      </button>
                      {lead.aiInterest && <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${INTEREST_STYLE[lead.aiInterest] ?? ''}`}>{lead.aiInterest}</span>}
                    </span>
                  )}
                  {lead.emailOptOut && <span className="block whitespace-nowrap text-[10.5px] font-normal text-[#888888]">unsubscribed from emails</span>}
                  {lead.offerCode && (
                    <span className={`block whitespace-nowrap text-[11px] font-bold ${offerExpired(lead.offerExpiresAt) ? 'text-[#B7A9A9] line-through' : 'text-[#C12223]'}`}>
                      {lead.offerPercent}% off · {lead.offerCode}
                    </span>
                  )}
                  {lead.offerCode && lead.offerExpiresAt && (
                    <span className="block whitespace-nowrap text-[10.5px] font-normal text-[#888888]">{offerExpired(lead.offerExpiresAt) ? 'offer expired' : `valid till ${formatIst(new Date(lead.offerExpiresAt))}`}</span>
                  )}
                </td>
                <td className="px-3 py-3 text-[#555555]" title={lead.consentChannels.length ? `Agreed to be contacted by: ${lead.consentChannels.join(', ')}` : undefined}>
                  {lead.phone}
                  {lead.email && <span className="block text-[11px] text-[#888888]">{lead.email}</span>}
                  <ContactButtons lead={lead} counsellor={counsellorName(lead.assignedTo, admins)} />
                </td>
                <td className="px-3 py-3 text-[#555555] text-xs max-w-[100px] truncate" title={lead.message || ''}>{lead.message || '—'}</td>
                <td className="px-3 py-3 text-[#555555] text-xs">
                  {lead.source.replace(/_/g, ' ')}
                  <span className="block text-[11px] text-[#888888]">{new Date(lead.createdAt).toLocaleDateString()}</span>
                </td>
                <td className="px-3 py-3">
                  <select
                    value={lead.assignedTo ?? ''}
                    onChange={(e) => patchLead(lead.id, { assignedTo: e.target.value || null })}
                    aria-label={`Assign ${lead.fullName}`}
                    className="max-w-[125px] rounded-lg border border-[#F3DCDD] bg-white px-2 py-1 text-xs text-[#1F1A1C] outline-none cursor-pointer"
                  >
                    <option value="">Unassigned</option>
                    {lead.assignedTo && !admins.some((a) => a.value === lead.assignedTo) && <option value={lead.assignedTo}>{lead.assignedTo}</option>}
                    <AdminOptions admins={admins} />
                  </select>
                </td>
                <td className="px-3 py-3">
                  <input
                    type="date"
                    value={lead.nextFollowUpAt ?? ''}
                    onChange={(e) => patchLead(lead.id, { nextFollowUpAt: e.target.value || null })}
                    aria-label={`Next follow-up for ${lead.fullName}`}
                    className={`rounded-lg border px-2 py-1 text-xs outline-none cursor-pointer ${isDue(lead) ? 'border-[#C12223] bg-[#FDEAE9] font-bold text-[#C12223]' : 'border-[#F3DCDD] bg-white text-[#1F1A1C]'}`}
                  />
                </td>
                <td className="px-3 py-3">
                  <span className="relative inline-block">
                    <span className={`absolute left-2.5 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full pointer-events-none ${STATUS_DOTS[lead.status] ?? 'bg-gray-400'}`} />
                    <select
                      value={lead.status}
                      onChange={(e) => handleStatusChange(lead.id, e.target.value)}
                      className={`pl-6 pr-2.5 py-1 rounded-lg text-xs font-bold border-0 outline-none cursor-pointer ${STATUS_COLORS[lead.status]}`}
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </span>
                </td>
              </tr>
            ))}
            {filteredLeads.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[#888888] text-sm">
                  {activeCount > 0 ? 'No leads match these filters.' : 'No leads yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {chatOf && (
        <LeadChatPanel
          leadId={chatOf.id}
          name={chatOf.name}
          onClose={() => setChatOf(null)}
          onInterest={(id, interest) => setLeads((p) => p.map((l) => (l.id === id ? { ...l, aiInterest: interest } : l)))}
        />
      )}
    </div>
  );
}
