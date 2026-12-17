/**
 * Email/password Login & Registration screen for Club Hosts and Co-hosts.
 * Guests who only want offline quick-pairing or public spectator links do not need to visit this page.
 */
import { useEffect, useState } from 'react';
import { ArrowLeft, ShieldCheck } from 'iconoir-react';
import { api, setToken } from '../api';
import type { AuthResponse } from '../types';

interface Props {
  onAuth: (auth: AuthResponse) => Promise<void> | void;
  onBackToLobby?: () => void;
  registrationEnabled?: boolean;
  initialMode?: 'login' | 'register';
}

export function AuthPage({
  onAuth,
  onBackToLobby,
  registrationEnabled = true,
  initialMode = 'login',
}: Props) {
  const [rawMode, setMode] = useState<'login' | 'register'>(initialMode);
  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);
  const mode = registrationEnabled ? rawMode : 'login';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  /** Authenticates or registers the user, persists the returned JWT, and hands off to `App` to load clubs. */
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(email.trim(), password)
          : await api.register(email.trim(), password, displayName.trim());
      if (res.token) setToken(res.token);
      await onAuth(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-main flex flex-col justify-center px-4 py-8">
      <div className="w-full max-w-sm mx-auto ps-card p-6">
        {onBackToLobby && (
          <button
            type="button"
            onClick={onBackToLobby}
            className="mb-4 min-h-[40px] -ml-1 px-1 inline-flex items-center gap-1.5 text-xs font-medium text-secondary hover:text-primary"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Quay lại Xếp sân lẻ & Đo trình</span>
          </button>
        )}

        <div className="flex items-center gap-2.5 mb-2">
          <div className="w-9 h-9 rounded-xl bg-accent text-accent-ink flex items-center justify-center font-semibold text-base">
            P
          </div>
          <div>
            <h1 className="text-lg font-semibold">PickleSet CLB</h1>
            <p className="text-xs text-secondary">Lưu thành viên & phát link xem trực tiếp</p>
          </div>
        </div>

        {registrationEnabled ? (
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-elevated mt-5 mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`min-h-[40px] rounded-lg text-sm font-medium transition ${
                mode === 'login' ? 'bg-card text-primary border border-subtle' : 'text-secondary'
              }`}
            >
              Đăng nhập
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`min-h-[40px] rounded-lg text-sm font-medium transition ${
                mode === 'register' ? 'bg-card text-primary border border-subtle' : 'text-secondary'
              }`}
            >
              Đăng ký
            </button>
          </div>
        ) : (
          <div className="mt-4 mb-4 p-2.5 rounded-xl ps-subtle text-xs text-secondary text-center">
            Hệ thống hiện đang tạm đóng đăng ký tài khoản mới
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <div>
              <label className="block text-sm font-medium mb-1.5">Tên hiển thị</label>
              <input
                type="text"
                required
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="VD: Minh (Chủ tịch CLB)"
                className="ps-input w-full"
              />
            </div>
          )}

          <div>
            <label className="block text-sm font-medium mb-1.5">Email</label>
            <input
              type="email"
              required
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ban@example.com"
              className="ps-input w-full"
            />
          </div>

          <div>
            <label className="block text-sm font-medium mb-1.5">Mật khẩu</label>
            <input
              type="password"
              required
              minLength={6}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Tối thiểu 6 ký tự"
              className="ps-input w-full"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-status-danger-bg border border-status-danger/30 text-xs text-status-danger font-medium"
            >
              {error}
            </div>
          )}

          <button type="submit" disabled={loading} className="w-full min-h-[46px] ps-btn-primary">
            {loading ? 'Đang xử lý...' : mode === 'login' ? 'Vào quản lý CLB' : 'Tạo tài khoản Host'}
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-subtle flex items-center gap-2 text-xs text-secondary">
          <ShieldCheck className="w-4 h-4 text-accent shrink-0" />
          <span>Người chơi xem lịch qua link công khai không cần đăng nhập.</span>
        </div>
      </div>
    </div>
  );
}
