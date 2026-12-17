import { useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import {
  ArrowLeft,
  Clock,
  Community,
  Group,
  HalfMoon,
  HomeSimple,
  Menu,
  Settings,
  Shield,
  StatsUpSquare,
  SunLight,
  Xmark,
} from 'iconoir-react';
import { isDarkTheme, useTheme } from '../../theme';
import type { AuthResponse } from '../../types';

interface Props {
  user: AuthResponse;
  children: ReactNode;
}

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  MODERATOR: 'Moderator',
  SUPPORT: 'Support',
};

/**
 * Minimalist, theme-aware shell for `/admin/*`.
 * Replaces the 5-tab player bottom bar with a slim left sidebar (desktop) / drawer (mobile)
 * and automatically inherits the user's active PickleSet theme via CSS variables.
 */
export function AdminLayout({ user, children }: Props) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { themePref, toggleTheme } = useTheme();
  const isSuperAdmin = user.systemRole === 'SUPER_ADMIN';

  const navGroups = [
    {
      title: 'Vận hành',
      items: [
        { to: '/admin', label: 'Tổng quan', icon: HomeSimple, end: true },
        { to: '/admin/users', label: 'Tài khoản', icon: Group, end: false },
        { to: '/admin/clubs', label: 'CLB & Buổi đánh', icon: Community, end: false },
        { to: '/admin/ratings', label: 'Đo trình', icon: StatsUpSquare, end: false },
      ],
    },
    {
      title: 'Hệ thống',
      items: [
        { to: '/admin/settings', label: 'Cấu hình & Flags', icon: Settings, end: false },
        ...(isSuperAdmin
          ? [{ to: '/admin/audit-logs', label: 'Nhật ký bảo mật', icon: Clock, end: false }]
          : []),
      ],
    },
  ];

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="px-4 py-4 border-b border-subtle flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-accent text-accent-ink flex items-center justify-center shrink-0">
            <Shield className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">PickleSet Admin</p>
            <p className="text-[11px] text-secondary truncate">
              {ROLE_LABELS[user.systemRole] ?? user.systemRole}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="Đóng menu"
          className="lg:hidden min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-secondary hover:bg-elevated"
        >
          <Xmark className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {navGroups.map((group) => (
          <div key={group.title} className="space-y-1">
            <p className="px-2.5 text-[10px] font-medium uppercase tracking-wider text-muted">
              {group.title}
            </p>
            {group.items.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                onClick={() => setDrawerOpen(false)}
                className={({ isActive }) =>
                  `min-h-[40px] px-2.5 rounded-xl flex items-center gap-2.5 text-xs font-medium transition ${
                    isActive
                      ? 'bg-accent-soft text-accent border border-accent-border'
                      : 'text-secondary hover:text-primary hover:bg-elevated border border-transparent'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{label}</span>
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-subtle space-y-2">
        <div className="px-2.5 py-2 rounded-xl bg-elevated flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium truncate">{user.displayName}</p>
            <p className="text-[10px] text-secondary truncate">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            title={isDarkTheme(themePref) ? 'Chuyển sang Sáng' : 'Chuyển sang Tối'}
            className="min-h-[32px] min-w-[32px] rounded-lg border border-subtle bg-card hover:bg-main flex items-center justify-center shrink-0"
          >
            {isDarkTheme(themePref) ? (
              <HalfMoon className="w-3.5 h-3.5 text-accent" />
            ) : (
              <SunLight className="w-3.5 h-3.5 text-primary" />
            )}
          </button>
        </div>

        <Link
          to="/"
          className="min-h-[40px] px-2.5 rounded-xl border border-subtle bg-card hover:bg-elevated text-xs font-medium text-secondary hover:text-primary flex items-center gap-2 transition"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span>Quay lại PickleSet</span>
        </Link>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-main text-primary flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 bg-card border-r border-subtle sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/60" onClick={() => setDrawerOpen(false)} />
          <aside className="relative z-10 w-64 max-w-[82vw] bg-card border-r border-subtle h-full">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="lg:hidden sticky top-0 z-30 bg-card border-b border-subtle px-4 py-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Mở menu quản trị"
            className="min-h-[38px] min-w-[38px] rounded-xl border border-subtle bg-elevated flex items-center justify-center"
          >
            <Menu className="w-4 h-4" />
          </button>
          <span className="text-sm font-semibold">PickleSet Admin</span>
          <Link
            to="/"
            className="text-xs text-accent font-medium px-2 py-1 rounded-lg hover:bg-accent-soft"
          >
            Thoát
          </Link>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
