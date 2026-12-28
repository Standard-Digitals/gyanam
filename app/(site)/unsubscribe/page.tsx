import { buildMetadata } from '@/lib/metadata';
import { leadIdFromToken } from '@/lib/unsubscribe';
import UnsubscribeButton from './UnsubscribeButton';

export const metadata = buildMetadata({ title: 'Unsubscribe', path: 'unsubscribe', noIndex: true });
export const dynamic = 'force-dynamic';

export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ t?: string | string[] }> }) {
  const raw = (await searchParams).t;
  const token = Array.isArray(raw) ? raw[0] : raw;
  let valid = false;
  try {
    valid = Boolean(token && leadIdFromToken(token));
  } catch {
    valid = false;
  }

  return (
    <main className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="font-heading text-2xl font-black text-[#1F1A1C]">Stop these emails?</h1>
      {valid && token ? (
        <UnsubscribeButton token={token} />
      ) : (
        <p className="mt-3 text-[15px] text-[#3a3437]">This link is not valid. If you want the emails to stop, reply to any of them and we will stop them for you.</p>
      )}
    </main>
  );
}
