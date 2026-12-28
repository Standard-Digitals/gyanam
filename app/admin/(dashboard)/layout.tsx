import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { getCurrentAdmin } from '@/lib/adminSession';
import AccountMenu from './AccountMenu';
import CommandPalette from './_components/CommandPalette';
import NotificationBell, { type NotificationItem } from './_components/NotificationBell';
import { NAV_GROUPS } from './_components/navConfig';
import { canAccess, counsellorLeadFilter } from '@/lib/adminAccess';

export default async function AdminDashboardLayout({ children }: { children: React.ReactNode }) {
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const admin = await getCurrentAdmin();
  const role = admin?.role ?? '';
  // A counsellor is told only about their own leads, and is not even counted the tickets, orders or students.
  const counsellor = role === 'counsellor' && admin !== null;
  const [newLeads, openTickets, pendingOrders, newEnrollments, studentsCount, notifPrefs] = await Promise.all([
    prisma.lead.count({ where: { status: 'NEW', ...(counsellor && admin ? counsellorLeadFilter(admin.email) : {}) } }),
    counsellor ? 0 : prisma.supportTicket.count({ where: { status: 'OPEN' } }),
    counsellor ? 0 : prisma.order.count({ where: { orderStatus: 'PLACED' } }),
    counsellor ? 0 : prisma.enrollment.count({ where: { enrolledAt: { gte: since24h } } }),
    counsellor ? 0 : prisma.user.count(),
    prisma.notificationPreference.upsert({ where: { id: 'default' }, update: {}, create: { id: 'default' } }),
  ]);
  const navGroups = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => canAccess(role, i.href)) })).filter((g) => g.items.length > 0);
  const adminProfile = admin ? await prisma.adminUser.findUnique({ where: { id: admin.adminId }, select: { name: true } }) : null;
  const initial = admin?.email?.[0]?.toUpperCase() ?? 'A';

  const formatCompact = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  const badges: Record<string, string> = { students: formatCompact(studentsCount) };

  const notifications: NotificationItem[] = [
    ...(notifPrefs.newEnrollments && newEnrollments > 0 ? [{ id: 'enrollments', icon: 'enrollment' as const, text: `${newEnrollments} new enrollment${newEnrollments === 1 ? '' : 's'} in the last 24 hours`, href: '/admin/students' }] : []),
    ...(notifPrefs.newLeads && newLeads > 0 ? [{ id: 'leads', icon: 'lead' as const, text: `${newLeads} new lead${newLeads === 1 ? '' : 's'} waiting for follow-up`, href: '/admin/leads' }] : []),
    ...(notifPrefs.openTickets && openTickets > 0 ? [{ id: 'tickets', icon: 'ticket' as const, text: `${openTickets} support ticket${openTickets === 1 ? '' : 's'} still open`, href: '/admin/tickets' }] : []),
    ...(notifPrefs.pendingOrders && pendingOrders > 0 ? [{ id: 'orders', icon: 'order' as const, text: `${pendingOrders} order${pendingOrders === 1 ? '' : 's'} pending dispatch`, href: '/admin/orders' }] : []),
  ];

  return (
    <div className="min-h-screen bg-[#FFF5F5] flex">
      <aside className="w-64 shrink-0 bg-gradient-to-b from-[#3D1113] to-[#2A0C0D] flex flex-col justify-between max-h-screen sticky top-0 overflow-y-auto">
        <div className="p-5">
          <div className="flex items-center gap-2.5 mb-8 px-1">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#EF4444] to-[#C12223] flex items-center justify-center font-heading font-black text-white text-sm shrink-0">
              G
            </div>
            <div className="min-w-0">
              <p className="font-heading font-black text-white text-sm leading-tight truncate">GYANM</p>
              <p className="text-[10px] font-plexmono uppercase tracking-wider text-white/40 leading-tight">Control Room</p>
            </div>
          </div>

          <nav className="space-y-5">
            {navGroups.map((group) => (
              <div key={group.label}>
                <p className="px-3 mb-1.5 text-[10px] font-plexmono uppercase tracking-widest text-white/35 font-semibold">
                  {group.label}
                </p>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const badge = 'badgeKey' in item ? badges[item.badgeKey as string] : undefined;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className="group relative flex items-center gap-2.5 pl-3 pr-3 py-2 rounded-xl text-sm font-semibold text-white/65 hover:bg-white/10 hover:text-white transition"
                      >
                        <span className="absolute left-0 top-1/2 -translate-y-1/2 h-4 w-[3px] rounded-full bg-[#FF6B6B] opacity-0 group-hover:opacity-60 transition-opacity" />
                        <Icon size={16} strokeWidth={2.25} className="shrink-0" />
                        <span className="truncate flex-1">{item.label}</span>
                        {badge && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-white/10 text-white/70">
                            {badge}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        <div className="p-4 border-t border-white/10">
          {admin && <AccountMenu name={adminProfile?.name ?? ''} email={admin.email} role={admin.role} />}
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-10 bg-white/80 backdrop-blur-md border-b border-[#F3DCDD] px-8 py-3.5 flex items-center justify-between gap-4">
          <CommandPalette role={role} />
          <div className="flex items-center gap-3 ml-auto">
            <NotificationBell items={notifications} />
            <div className="w-8 h-8 rounded-full bg-[#FDEAEA] flex items-center justify-center text-[#C12223] text-xs font-black shrink-0">
              {initial}
            </div>
          </div>
        </header>
        <main className="flex-1 p-8">{children}</main>
      </div>
    </div>
  );
}
