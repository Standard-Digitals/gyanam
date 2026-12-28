import { buildMetadata } from '@/lib/metadata';
import { getSiteContact } from '@/lib/data/siteSettings';
import { POLICY_UPDATED, privacySections } from '@/lib/privacyPolicy';

export const metadata = buildMetadata({
  title: 'Privacy Policy',
  description: 'What personal details we collect, why, who sees them, and your choices.',
  path: 'privacy-policy',
});

// The academy name, email and phone come from the admin settings, so they are read when the page is asked for.
export const dynamic = 'force-dynamic';

export default async function PrivacyPolicyPage() {
  const contact = await getSiteContact();
  const sections = privacySections({ academyName: contact.academyName, email: contact.email, phone: contact.phone });

  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:py-16">
      <h1 className="font-heading text-3xl font-black text-[#1F1A1C] sm:text-4xl">Privacy Policy</h1>
      <p className="mt-2 text-sm text-[#6a6368]">Last updated: {POLICY_UPDATED}</p>

      <nav aria-label="Sections" className="mt-6 flex flex-wrap gap-2">
        {sections.map((s) => (
          <a key={s.id} href={`#${s.id}`} className="rounded-full border border-[#F3DCDD] bg-white px-3 py-1 text-xs font-semibold text-[#C12223] hover:bg-[#FDEAE9]">
            {s.title}
          </a>
        ))}
      </nav>

      <div className="mt-8 space-y-8">
        {sections.map((s) => (
          <section key={s.id} id={s.id} className="scroll-mt-24">
            <h2 className="font-heading text-xl font-black text-[#1F1A1C]">{s.title}</h2>
            {s.paragraphs?.map((p, i) => (
              <p key={i} className="mt-2 text-[15px] leading-relaxed text-[#3a3437]">
                {p}
              </p>
            ))}
            {s.bullets && (
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed text-[#3a3437]">
                {s.bullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </main>
  );
}
