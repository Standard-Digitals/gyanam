import { Suspense } from 'react';
import ContactPage from '@/features/contact/ContactPage';
import { buildMetadata } from '@/lib/metadata';
import { getSiteContact } from '@/lib/data/siteSettings';

export const metadata = buildMetadata({
  title: 'Contact Us — GYANM Academy',
  path: 'contact',
});

export default async function Page() {
  const contact = await getSiteContact();
  return (
    <Suspense>
      <ContactPage contact={contact} />
    </Suspense>
  );
}
