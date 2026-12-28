'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronsUpDown, User, LogOut, KeyRound } from 'lucide-react';
import { ADMIN_ROLE_LABELS } from './_components/AdminUI';

export default function AccountMenu({
  name,
  email,
  role,
}: {
  name: string;
  email: string;
  role: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [changing, setChanging] = useState(false);
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMessage, setPwMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const initial = (name || email)[0]?.toUpperCase() ?? 'A';
  const roleLabel = ADMIN_ROLE_LABELS[role] ?? role;

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setShowProfile(false);
      }
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.next !== pw.again) {
      setPwMessage({ ok: false, text: 'The two new passwords do not match' });
      return;
    }
    setPwBusy(true);
    setPwMessage(null);
    try {
      const res = await fetch('/api/admin/account/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current: pw.current, next: pw.next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPwMessage({ ok: false, text: data.error || 'Could not change the password' });
        return;
      }
      setPw({ current: '', next: '', again: '' });
      setPwMessage({ ok: true, text: 'Password changed.' });
      setTimeout(() => {
        setChanging(false);
        setPwMessage(null);
      }, 1800);
    } catch {
      setPwMessage({ ok: false, text: 'Could not change the password. Check your connection.' });
    } finally {
      setPwBusy(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/api/admin/auth/logout', { method: 'POST' });
    router.push('/admin/login');
    router.refresh();
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-xl hover:bg-white/10 transition cursor-pointer"
      >
        <div className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-white text-xs font-bold shrink-0">
          {initial}
        </div>
        <div className="min-w-0 flex-1 text-left">
          <p className="text-xs font-semibold text-white truncate">{name || email}</p>
          <p className="text-[10px] text-white/45 truncate">{roleLabel}</p>
        </div>
        <ChevronsUpDown size={14} className="text-white/40 shrink-0" />
      </button>

      {open && (
        <div className="absolute bottom-[calc(100%+6px)] left-0 right-0 bg-white border border-[#F3DCDD] rounded-xl shadow-2xl overflow-hidden z-30">
          {showProfile ? (
            <div className="p-3 space-y-1 border-b border-gray-100">
              <p className="text-[10px] font-bold text-[#888888] uppercase">My Profile</p>
              <p className="text-sm font-bold text-[#1F1A1C]">{name || 'Unnamed'}</p>
              <p className="text-xs text-[#888888]">{email}</p>
              <p className="text-xs text-[#C12223] font-semibold">{roleLabel}</p>
            </div>
          ) : (
            <button
              onClick={() => setShowProfile(true)}
              className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-semibold text-[#1F1A1C] hover:bg-[#FBF6F4] text-left cursor-pointer"
            >
              <User size={15} strokeWidth={2.25} />
              My Profile
            </button>
          )}
          {changing ? (
            <form onSubmit={submitPassword} className="p-3 space-y-2 border-b border-gray-100">
              <p className="text-[10px] font-bold text-[#888888] uppercase">Change password</p>
              <input type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} placeholder="Current password" autoComplete="current-password" required className="w-full px-2.5 py-1.5 text-xs border border-[#F3DCDD] rounded-lg" />
              <input type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} placeholder="New password (10+ characters)" autoComplete="new-password" required className="w-full px-2.5 py-1.5 text-xs border border-[#F3DCDD] rounded-lg" />
              <input type="password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} placeholder="New password again" autoComplete="new-password" required className="w-full px-2.5 py-1.5 text-xs border border-[#F3DCDD] rounded-lg" />
              {pwMessage && <p className={`text-[11px] font-semibold ${pwMessage.ok ? 'text-[#127A52]' : 'text-red-600'}`}>{pwMessage.text}</p>}
              <div className="flex gap-2">
                <button type="submit" disabled={pwBusy} className="px-3 py-1.5 bg-[#C12223] text-white font-bold text-xs rounded-lg disabled:opacity-50 cursor-pointer">
                  {pwBusy ? 'Saving...' : 'Save'}
                </button>
                <button type="button" onClick={() => { setChanging(false); setPwMessage(null); }} className="px-3 py-1.5 text-xs font-semibold text-[#888888] cursor-pointer">
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <button
              onClick={() => setChanging(true)}
              className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-semibold text-[#1F1A1C] hover:bg-[#FBF6F4] text-left cursor-pointer"
            >
              <KeyRound size={15} strokeWidth={2.25} />
              Change password
            </button>
          )}
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 text-left cursor-pointer"
          >
            <LogOut size={15} strokeWidth={2.25} />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
