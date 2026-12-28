'use client';
import { useState } from 'react';

export default function UnsubscribeButton({ token }: { token: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const submit = async () => {
    setState('busy');
    try {
      const res = await fetch('/api/unsubscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error || 'Something went wrong. Please try again.');
        setState('error');
        return;
      }
      setState('done');
    } catch {
      setMessage('Something went wrong. Please check your connection and try again.');
      setState('error');
    }
  };

  if (state === 'done') return <p className="mt-3 text-[15px] font-semibold text-[#127A52]">Done. We will not send you these emails any more.</p>;
  return (
    <>
      <p className="mt-3 text-[15px] text-[#3a3437]">If you press the button, we will stop emailing you about your enquiry. This does not affect anything else.</p>
      {state === 'error' && <p className="mt-3 text-sm font-semibold text-[#C12223]">{message}</p>}
      <button
        type="button"
        onClick={submit}
        disabled={state === 'busy'}
        className="mt-6 rounded-xl bg-[#C12223] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#A91C1D] disabled:opacity-50"
      >
        {state === 'busy' ? 'Please wait…' : 'Yes, stop the emails'}
      </button>
    </>
  );
}
