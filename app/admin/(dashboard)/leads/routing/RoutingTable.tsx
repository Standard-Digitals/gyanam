'use client';
import { useState } from 'react';

interface CourseRow {
  id: string;
  title: string;
  targetExam: string;
  counsellor: string | null;
}
interface AdminOption {
  value: string;
  label: string;
}

export default function RoutingTable({ courses: initial, admins }: { courses: CourseRow[]; admins: AdminOption[] }) {
  const [courses, setCourses] = useState(initial);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState('');

  const choose = async (id: string, counsellor: string) => {
    const before = courses;
    setError('');
    setCourses((prev) => prev.map((c) => (c.id === id ? { ...c, counsellor: counsellor || null } : c)));
    try {
      const res = await fetch('/api/admin/course-counsellors', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseId: id, counsellor: counsellor || null }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setCourses(before);
        setError(data.error || 'Could not save. Please try again.');
        return;
      }
      setSaved(id);
      setTimeout(() => setSaved((s) => (s === id ? null : s)), 2000);
    } catch {
      setCourses(before);
      setError('Could not save. Please check your connection.');
    }
  };

  return (
    <div className="space-y-3">
      {error && <p className="text-sm font-semibold text-[#C12223]">{error}</p>}
      <div className="bg-white rounded-2xl border border-[#F3DCDD] shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#F3DCDD] text-left text-[11px] uppercase text-[#888888] font-bold font-plexmono tracking-wide">
              <th className="px-4 py-3">Course</th>
              <th className="px-4 py-3">Exam</th>
              <th className="px-4 py-3">Counsellor</th>
            </tr>
          </thead>
          <tbody>
            {courses.map((c) => (
              <tr key={c.id} className="border-b border-[#F3DCDD] last:border-0">
                <td className="px-4 py-3 font-semibold text-[#1F1A1C]">{c.title}</td>
                <td className="px-4 py-3 text-xs text-[#555555]">{c.targetExam}</td>
                <td className="px-4 py-3">
                  <select
                    value={c.counsellor ?? ''}
                    onChange={(e) => choose(c.id, e.target.value)}
                    aria-label={`Counsellor for ${c.title}`}
                    className="max-w-[240px] rounded-lg border border-[#F3DCDD] bg-white px-2 py-1.5 text-xs text-[#1F1A1C] outline-none cursor-pointer"
                  >
                    <option value="">Nobody (leads stay unassigned)</option>
                    {c.counsellor && !admins.some((a) => a.value === c.counsellor) && <option value={c.counsellor}>{c.counsellor}</option>}
                    {admins.map((a) => (
                      <option key={a.value} value={a.value}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                  {saved === c.id && <span className="ml-2 text-[11px] font-bold text-[#127A52]">Saved</span>}
                </td>
              </tr>
            ))}
            {courses.length === 0 && (
              <tr>
                <td colSpan={3} className="px-4 py-8 text-center text-[#888888] text-sm">
                  No courses yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
