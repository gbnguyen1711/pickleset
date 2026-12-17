/**
 * Authenticated user Settings overlay with three categories:
 * - `clubs`: switch active club, create new clubs (up to 10 hosted), or delete hosted clubs.
 * - `account`: view profile info, change password (rotating the stored JWT), and log out.
 * - `appearance`: choose any theme from the central `THEMES` registry (including settings-only palettes).
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle,
  Community,
  Key,
  LogOut,
  Plus,
  Shield,
  SunLight,
  Trash,
  User,
} from 'iconoir-react';
import { api, setToken } from '../api';
import type { AuthResponse, Club } from '../types';
import { THEMES, type ThemePreference } from '../theme';

interface Props {
  user: AuthResponse;
  clubs: Club[];
  selectedClub: Club | null;
  initialCategory?: 'account' | 'clubs' | 'appearance';
  themePref: ThemePreference;
  onThemeChange: (pref: ThemePreference) => void;
  onSelectClub: (club: Club) => Promise<void>;
  onCreateClub: (name: string) => Promise<void>;
  onDeleteClub: (club: Club) => Promise<void>;
  onLogout: () => void;
  onBack: () => void;
}

export function SettingsPage({
  user,
  clubs,
  selectedClub,
  initialCategory = 'clubs',
  themePref,
  onThemeChange,
  onSelectClub,
  onCreateClub,
  onDeleteClub,
  onLogout,
  onBack,
}: Props) {
  const [category, setCategory] = useState<'account' | 'clubs' | 'appearance'>(initialCategory);
  const [newClubName, setNewClubName] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Keep active sub-tab in sync when header shortcuts (Account chip vs Settings gear) open a specific category.
  useEffect(() => {
    setCategory(initialCategory);
  }, [initialCategory]);

  // Backend enforces a maximum of 10 clubs owned as HOST per account.
  const hostedCount = clubs.filter((c) => c.myRole === 'HOST').length;
  const maxClubs = user.maxClubs ?? 10;
  const isPlatformStaff = user.systemRole && user.systemRole !== 'USER';

  /** Updates the user's password and saves the newly issued JWT returned by the backend. */
  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (newPassword !== confirmPassword) {
      setError('Mật khẩu mới nhập lại chưa khớp.');
      return;
    }
    setSaving(true);
    try {
      const res = await api.changePassword(currentPassword, newPassword);
      if (res.token) setToken(res.token);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMessage('Đã đổi mật khẩu thành công.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đổi mật khẩu.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddClub(e: React.FormEvent) {
    e.preventDefault();
    if (!newClubName.trim()) return;
    setError(null);
    setMessage(null);
    setSaving(true);
    try {
      await onCreateClub(newClubName.trim());
      setNewClubName('');
      setMessage('Đã tạo và chuyển sang Câu lạc bộ mới.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo CLB.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="animate-stage-in space-y-5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-2 -ml-2 rounded-xl inline-flex items-center gap-1.5 text-sm font-medium text-secondary hover:text-primary hover:bg-elevated transition"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Quay lại</span>
        </button>
        <h2 className="text-lg font-semibold">Cài đặt</h2>
        <div className="w-16" />
      </div>

      {/* Active Club Indicator */}
      <div className="p-4 ps-card border-l-[3px] border-l-accent flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wider text-secondary">CLB đang chọn</p>
          <p className="text-base font-semibold truncate mt-0.5">
            {selectedClub ? selectedClub.name : 'Chưa chọn Câu lạc bộ nào'}
          </p>
        </div>
        {selectedClub && (
          <span className="px-2.5 py-1 rounded-lg bg-accent-soft border border-accent-border text-accent text-xs font-medium shrink-0">
            {selectedClub.myRole === 'HOST' ? 'Chủ CLB' : 'Đồng quản trị'}
          </span>
        )}
      </div>

      {/* Category Tabs */}
      <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-elevated border border-subtle">
        {(
          [
            { key: 'clubs', label: 'Câu lạc bộ', icon: Community },
            { key: 'account', label: 'Tài khoản', icon: User },
            { key: 'appearance', label: 'Giao diện', icon: SunLight },
          ] as const
        ).map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setCategory(key);
              setError(null);
              setMessage(null);
            }}
            className={`min-h-[46px] px-1.5 py-1.5 rounded-xl text-[11px] sm:text-sm font-medium flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 transition ${
              category === key
                ? 'bg-accent text-accent-ink'
                : 'text-secondary hover:text-primary'
            }`}
          >
            <Icon className="w-4 h-4" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {message && (
        <div className="p-3 rounded-xl bg-status-available-bg border border-accent-border text-xs font-medium text-accent">
          {message}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-status-danger-bg border border-status-danger/30 text-xs font-medium text-status-danger">
          {error}
        </div>
      )}

      {category === 'clubs' && (
        <div key="cat-clubs" className="animate-stage-in ps-card p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold">Câu lạc bộ của bạn ({hostedCount}/{maxClubs})</h3>
            <p className="text-xs text-secondary mt-0.5">
              Chạm để chuyển CLB đang thao tác.
            </p>
          </div>

          {clubs.length === 0 ? (
            <p className="text-sm text-secondary py-3 text-center">
              Bạn chưa có Câu lạc bộ nào. Hãy tạo CLB đầu tiên ở bên dưới.
            </p>
          ) : (
            <div className="space-y-2.5">
              {clubs.map((c) => {
                const isCurrent = selectedClub?.id === c.id;
                return (
                  <div
                    key={c.id}
                    className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 transition ${
                      isCurrent
                        ? 'border-accent-border bg-accent-soft'
                        : 'border-subtle hover:border-strong'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectClub(c)}
                      className="flex items-center gap-3 flex-1 text-left min-w-0"
                    >
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          isCurrent ? 'bg-accent text-accent-ink' : 'bg-elevated text-secondary'
                        }`}
                      >
                        {isCurrent ? <CheckCircle className="w-5 h-5" /> : <Community className="w-5 h-5" />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-sm truncate">{c.name}</span>
                          {isCurrent && (
                            <span className="px-2 py-0.5 rounded-full bg-accent text-accent-ink text-[10px] font-medium shrink-0">
                              Đang chọn
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-secondary">
                          Vai trò: {c.myRole === 'HOST' ? 'Chủ CLB' : 'Đồng quản trị'}
                        </p>
                      </div>
                    </button>

                    {c.myRole === 'HOST' && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (
                            confirm(
                              `Xóa vĩnh viễn CLB "${c.name}" cùng danh bạ và lịch sử buổi chơi?`
                            )
                          ) {
                            await onDeleteClub(c);
                            setMessage(`Đã xóa CLB "${c.name}".`);
                          }
                        }}
                        aria-label={`Xóa ${c.name}`}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-muted hover:text-status-danger hover:bg-status-danger-bg transition shrink-0"
                      >
                        <Trash className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {hostedCount < maxClubs && (
            <form onSubmit={handleAddClub} className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-subtle">
              <input
                type="text"
                value={newClubName}
                onChange={(e) => setNewClubName(e.target.value)}
                placeholder="Nhập tên Câu lạc bộ mới..."
                className="ps-input w-full sm:flex-1"
              />
              <button
                type="submit"
                disabled={saving}
                className="ps-btn-primary w-full sm:w-auto flex items-center justify-center gap-1.5 shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Thêm CLB</span>
              </button>
            </form>
          )}
        </div>
      )}

      {category === 'account' && (
        <div key="cat-account" className="animate-stage-in space-y-4">
          <div className="ps-card p-5 space-y-3">
            <h3 className="text-base font-semibold">Thông tin tài khoản</h3>
            <div className="p-4 rounded-xl ps-subtle space-y-2.5 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-secondary shrink-0">Tên hiển thị</span>
                <span className="font-medium text-right truncate">{user.displayName}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-secondary shrink-0">Email</span>
                <span className="text-right break-all">{user.email}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-secondary shrink-0">Số CLB đang sở hữu</span>
                <span className="font-medium text-accent tabular-nums">
                  {hostedCount}/{maxClubs}
                </span>
              </div>
            </div>

            {isPlatformStaff && (
              <Link
                to="/admin"
                className="w-full min-h-[44px] px-4 rounded-xl bg-accent-soft border border-accent-border text-accent text-sm font-medium flex items-center justify-between gap-2 hover:opacity-90 transition"
              >
                <span className="inline-flex items-center gap-2">
                  <Shield className="w-4 h-4" />
                  <span>Quản trị hệ thống</span>
                </span>
                <span className="text-xs opacity-80">{user.systemRole}</span>
              </Link>
            )}
          </div>

          <form onSubmit={handleChangePassword} className="ps-card p-5 space-y-3.5">
            <div className="flex items-center gap-2">
              <Key className="w-4 h-4 text-accent" />
              <h3 className="text-base font-semibold">Đổi mật khẩu</h3>
            </div>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Mật khẩu hiện tại"
              className="ps-input w-full"
            />
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Mật khẩu mới (tối thiểu 6 ký tự)"
              className="ps-input w-full"
            />
            <input
              type="password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Nhập lại mật khẩu mới"
              className="ps-input w-full"
            />
            <button type="submit" disabled={saving} className="w-full ps-btn-primary">
              {saving ? 'Đang cập nhật...' : 'Lưu mật khẩu mới'}
            </button>
          </form>

          <button
            type="button"
            onClick={onLogout}
            className="w-full min-h-[46px] ps-btn-secondary flex items-center justify-center gap-2 text-status-danger"
          >
            <LogOut className="w-4 h-4" />
            <span>Đăng xuất tài khoản</span>
          </button>
        </div>
      )}

      {category === 'appearance' && (
        <div key="cat-appearance" className="animate-stage-in ps-card p-5 space-y-3">
          <div>
            <h3 className="text-base font-semibold">Chế độ hiển thị</h3>
            <p className="text-xs text-secondary mt-0.5">
              Chọn bảng màu hiển thị.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {THEMES.map((theme) => {
              const active = themePref === theme.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => onThemeChange(theme.id)}
                  className={`p-4 rounded-2xl border text-left space-y-3 transition ${
                    active ? 'border-accent-border bg-accent-soft' : 'border-subtle hover:border-strong'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-subtle"
                      style={{ backgroundColor: theme.preview.bg }}
                      aria-hidden="true"
                    >
                      <span
                        className="w-4 h-4 rounded-md border border-black/10"
                        style={{ backgroundColor: theme.preview.card }}
                      />
                      <span
                        className="w-4 h-4 rounded-md"
                        style={{ backgroundColor: theme.preview.accent }}
                      />
                    </div>
                    {active && <CheckCircle className="w-5 h-5 text-accent shrink-0" />}
                  </div>
                  <div>
                    <p className="text-sm font-medium">{theme.name}</p>
                    <p className="text-xs text-secondary mt-0.5">{theme.description}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
