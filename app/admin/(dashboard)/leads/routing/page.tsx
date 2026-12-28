import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { PageHeader } from '../../_components/AdminUI';
import RoutingTable from './RoutingTable';

export default async function CounsellorRoutingPage() {
  const [courses, admins] = await Promise.all([
    prisma.course.findMany({ select: { id: true, title: true, targetExam: true, counsellor: true }, orderBy: { title: 'asc' } }),
    prisma.adminUser.findMany({ select: { name: true, email: true, role: true }, orderBy: { createdAt: 'asc' } }),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Counsellor routing"
        subtitle="Choose who looks after each course. A new lead for a course is assigned to that person and they get an email."
        action={
          <Link href="/admin/leads" className="rounded-xl border border-[#F3DCDD] bg-white px-3.5 py-2 text-xs font-bold text-[#1F1A1C]">
            Back to leads
          </Link>
        }
      />
      <RoutingTable
        courses={courses.map((c) => ({ id: c.id, title: c.title, targetExam: c.targetExam, counsellor: c.counsellor }))}
        admins={admins.map((a) => ({ value: a.email.toLowerCase(), label: a.name?.trim() || a.email, role: a.role }))}
      />
    </div>
  );
}
