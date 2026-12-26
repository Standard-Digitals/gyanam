'use client';
import { useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SearchModal } from '@/components/modals/SearchModal';
import { AuthModal } from '@/components/modals/AuthModal';
import { MentorshipModal } from '@/components/modals/MentorshipModal';
import type { Course, CurrentAffairItem, FreeResource } from '@/types';
import type { SiteContact } from '@/lib/siteContact';

interface SiteShellProps {
  children: React.ReactNode;
  courses: Course[];
  currentAffairs: CurrentAffairItem[];
  resources: FreeResource[];
  user: { name: string | null; phone: string } | null;
  banners: { id: string; badge: string; message: string; link: string | null }[];
  contact: SiteContact;
}

export function SiteShell({ children, courses, currentAffairs, resources, user, banners, contact }: SiteShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const isDashboard = pathname?.startsWith('/dashboard') ?? false;
  const [searchOpen, setSearchOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [mentorshipOpen, setMentorshipOpen] = useState(false);

  const handleOpenAuth = (mode: 'login' | 'signup' = 'login') => {
    setAuthMode(mode);
    setAuthOpen(true);
  };

  return (
    <>
      {!isDashboard && (
        <Header
          onOpenSearch={() => setSearchOpen(true)}
          onOpenAuth={handleOpenAuth}
          onOpenMentorship={() => setMentorshipOpen(true)}
          user={user}
          banners={banners}
          contact={contact}
        />
      )}

      <main>{children}</main>

      {!isDashboard && <Footer contact={contact} />}

      <SearchModal
        isOpen={searchOpen}
        onClose={() => setSearchOpen(false)}
        courses={courses}
        currentAffairs={currentAffairs}
        resources={resources}
        onSelectCourse={(id) => {
          const found = courses.find(c => c.id === id || c.slug === id);
          if (found) router.push(`/courses/${found.slug || found.id}`);
        }}
      />
      <AuthModal isOpen={authOpen} onClose={() => setAuthOpen(false)} initialMode={authMode} />
      <MentorshipModal isOpen={mentorshipOpen} onClose={() => setMentorshipOpen(false)} />
    </>
  );
}
