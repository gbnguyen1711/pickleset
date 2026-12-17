/**
 * Root router and application shell for PickleSet.
 * - `/s/:publicCode` renders `PublicSessionRoute` (read-only spectator scoreboard, no login required).
 * - `*` renders `MainApp`, which boots the authenticated user's clubs/sessions or falls back
 *   to the offline guest `QuickLobbyWorkspace` when unauthenticated.
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Clock,
  HalfMoon,
  HomeSimple,
  Play,
  Plus,
  Settings,
  SunLight,
  User,
  WarningTriangle,
} from 'iconoir-react';
import { api, getToken, setToken } from './api';
import { ClubLobbyHub } from './components/ClubLobbyHub';
import { NoClubEmptyState } from './components/NoClubEmptyState';
import { SkillRadarEvaluator } from './components/SkillSelfCheckModal';
import { AuthPage } from './pages/AuthPage';
import { ClubRosterPage } from './pages/ClubRosterPage';
import { QuickLobbyWorkspace } from './pages/QuickLobbyWorkspace';
import { SessionBuilderPage } from './pages/SessionBuilderPage';
import { SessionHistoryPage } from './pages/SessionHistoryPage';
import { SessionLivePage } from './pages/SessionLivePage';
import { SettingsPage } from './pages/SettingsPage';
import { isDarkTheme, useTheme } from './theme';
import {
  formatDateDDMMYYYY,
  type AuthResponse,
  type Club,
  type ClubAdmin,
  type Player,
  type PublicSystemConfigResponse,
  type RatingDisplayMode,
  type SessionDetail,
  type SessionSummary,
} from './types';

// Lazy-loaded Admin Portal subtree (kept completely out of the player bundle)
const AdminPortalApp = lazy(() => import('./pages/admin/AdminPortalApp'));

/**
 * Read-only spectator route (`/s/:publicCode`) shared via link/QR code so players
 * can follow live court assignments and standings without signing in.
 */
function PublicSessionRoute() {
  const { publicCode } = useParams<{ publicCode: string }>();
  const [ratingMode, setRatingMode] = useState<RatingDisplayMode>('REC');
  const { themePref, toggleTheme } = useTheme();

  return (
    <div className="min-h-screen bg-main text-primary pb-8">
      <header className="bg-card border-b border-subtle px-3 sm:px-4 py-2.5 sticky top-0 z-20">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-accent text-accent-ink flex items-center justify-center font-semibold text-sm shrink-0">
              P
            </div>
            <span className="font-semibold text-sm truncate">PickleSet Live</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs text-secondary">Chỉ xem</span>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Đổi Sáng / Tối"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-subtle bg-elevated"
            >
              {isDarkTheme(themePref) ? (
                <HalfMoon className="w-4 h-4 text-accent" />
              ) : (
                <SunLight className="w-4 h-4 text-primary" />
              )}
            </button>
          </div>
        </div>
      </header>
      <main className="max-w-2xl mx-auto px-3 py-4 sm:p-4 pb-safe">
        <SessionLivePage
          publicCode={publicCode}
          isAdmin={false}
          ratingMode={ratingMode}
          onRatingModeChange={setRatingMode}
        />
      </main>
    </div>
  );
}

/**
 * Primary authenticated shell and guest-lobby router.
 * Manages auth bootstrap, active club selection, club roster/session state,
 * bottom-tab navigation (`live`, `history`, `roster`, `quiz`, `quick`), and Settings overlay.
 */
function MainApp() {
  const { themePref, setThemePref, toggleTheme } = useTheme();
  const [user, setUser] = useState<AuthResponse | null>(null);
  // Toggles between guest QuickLobbyWorkspace and AuthPage ('login' or 'register') when signed out.
  const [authScreenMode, setAuthScreenMode] = useState<'login' | 'register' | null>(null);
  // Prompt newly registered users with 0 clubs to create their first club immediately.
  const [showPostSignupClubPrompt, setShowPostSignupClubPrompt] = useState(false);
  // Non-null overlays SettingsPage on top of the active bottom-nav tab.
  const [settingsCategory, setSettingsCategory] = useState<'clubs' | 'account' | 'appearance' | null>(null);
  const [booting, setBooting] = useState(true);
  const [clubs, setClubs] = useState<Club[]>([]);
  const [selectedClub, setSelectedClub] = useState<Club | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [admins, setAdmins] = useState<ClubAdmin[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<SessionDetail | null>(null);
  const [switchingSessionId, setSwitchingSessionId] = useState<number | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const [nav, setNav] = useState<'menu' | 'live' | 'history' | 'roster' | 'quiz' | 'quick'>('menu');
  const [ratingMode, setRatingMode] = useState<RatingDisplayMode>('REC');
  const [newClubName, setNewClubName] = useState('');
  const [clubError, setClubError] = useState<string | null>(null);
  const [sysConfig, setSysConfig] = useState<PublicSystemConfigResponse | null>(null);

  /** Fetches roster, co-host admins, and sessions in parallel, then opens the most recent session. */
  async function loadClubData(club: Club) {
    const [p, a, s] = await Promise.all([
      api.listPlayers(club.id),
      api.listAdmins(club.id),
      api.listSessions(club.id),
    ]);
    setPlayers(p);
    setAdmins(a);
    setSessions(s);
    if (s.length > 0) {
      try {
        setActiveSession(await api.getSession(s[0].id));
      } catch {
        setActiveSession(null);
      }
    } else {
      setActiveSession(null);
    }
  }

  /**
   * Restores an existing JWT session on app startup in 1 parallel round-trip (`me` + `listClubs`),
   * unblocking the Main Menu immediately while club roster/sessions hydrate in the background.
   */
  async function bootstrap() {
    if (!getToken()) {
      setBooting(false);
      return;
    }
    try {
      const [me, myClubs] = await Promise.all([api.me(), api.listClubs()]);
      setUser(me);
      setClubs(myClubs);
      if (myClubs.length > 0) {
        setSelectedClub(myClubs[0]);
        setBooting(false);
        // Hydrate roster & latest session without blocking the initial Main Menu paint
        void loadClubData(myClubs[0]).catch(() => {});
        return;
      }
    } catch {
      setToken(null);
      setUser(null);
    } finally {
      setBooting(false);
    }
  }

  useEffect(() => {
    bootstrap();
    api
      .getPublicSystemConfig()
      .then(setSysConfig)
      .catch(() => {
        // Ignore if offline or backend not running
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSelectClub(club: Club) {
    setSelectedClub(club);
    setCreatingSession(false);
    await loadClubData(club);
  }

  /** Creates a new club, selects it immediately, and sends the user to its roster tab to add players. */
  async function handleCreateClub(name: string) {
    const created = await api.createClub(name);
    const nextClubs = [created, ...clubs];
    setClubs(nextClubs);
    setSelectedClub(created);
    setShowPostSignupClubPrompt(false);
    await loadClubData(created);
    setNav('roster');
  }

  /** Deletes a club and falls back to the next remaining club (or clears all club state if none remain). */
  async function handleDeleteClub(club: Club) {
    await api.deleteClub(club.id);
    const remaining = clubs.filter((c) => c.id !== club.id);
    setClubs(remaining);
    if (remaining.length > 0) {
      setSelectedClub(remaining[0]);
      await loadClubData(remaining[0]);
    } else {
      setSelectedClub(null);
      setPlayers([]);
      setAdmins([]);
      setSessions([]);
      setActiveSession(null);
    }
  }

  function handleLogout() {
    setToken(null);
    setUser(null);
    setSettingsCategory(null);
    setAuthScreenMode(null);
    setShowPostSignupClubPrompt(false);
    setClubs([]);
    setSelectedClub(null);
    setActiveSession(null);
  }

  const isPlatformStaff = Boolean(user?.systemRole && user.systemRole !== 'USER');
  const announcement = sysConfig?.globalAnnouncement;
  const globalBanner =
    announcement?.enabled && announcement.message ? (
      <div
        className={`px-4 py-2 text-xs font-medium text-center border-b ${
          announcement.type === 'danger'
            ? 'bg-status-danger-bg border-status-danger/30 text-status-danger'
            : announcement.type === 'warning'
            ? 'bg-status-playing-bg border-status-playing/30 text-status-playing'
            : 'bg-accent-soft border-accent-border text-accent'
        }`}
      >
        {announcement.message}
      </div>
    ) : null;

  // Maintenance screen for regular users when maintenance_mode is enabled (staff bypasses cleanly)
  if (sysConfig?.maintenanceMode && !isPlatformStaff && !authScreenMode) {
    return (
      <div className="min-h-screen bg-main text-primary flex items-center justify-center p-6">
        <div className="ps-card max-w-sm w-full p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-status-playing-bg text-status-playing flex items-center justify-center mx-auto">
            <WarningTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold">Hệ thống đang bảo trì</h1>
            <p className="text-xs text-secondary leading-relaxed">
              PickleSet đang được nâng cấp để phục vụ sân đấu mượt mà hơn. Vui lòng quay lại sau ít phút.
            </p>
          </div>
          {announcement?.enabled && announcement.message && (
            <p className="text-xs p-3 rounded-xl ps-subtle text-primary">{announcement.message}</p>
          )}
          <button
            type="button"
            onClick={() => {
              if (user) {
                setToken(null);
                setUser(null);
              }
              setAuthScreenMode('login');
            }}
            className="text-xs text-secondary hover:text-accent underline"
          >
            {user ? 'Đổi tài khoản Quản trị viên' : 'Đăng nhập Quản trị viên'}
          </button>
        </div>
      </div>
    );
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-secondary">
        Đang tải...
      </div>
    );
  }

  // Unauthenticated visitors land directly in the offline QuickLobbyWorkspace unless they tap Login/Register.
  if (!user) {
    if (authScreenMode) {
      return (
        <AuthPage
          initialMode={authScreenMode}
          registrationEnabled={sysConfig?.enableRegistration ?? true}
          onBackToLobby={() => setAuthScreenMode(null)}
          onAuth={async (auth) => {
            setUser(auth);
            setAuthScreenMode(null);
            if (sysConfig?.maintenanceMode && (!auth.systemRole || auth.systemRole === 'USER')) {
              return;
            }
            const myClubs = await api.listClubs();
            setClubs(myClubs);
            if (myClubs.length > 0) {
              setSelectedClub(myClubs[0]);
              setShowPostSignupClubPrompt(false);
              await loadClubData(myClubs[0]);
            } else {
              setShowPostSignupClubPrompt(true);
            }
          }}
        />
      );
    }

    return (
      <QuickLobbyWorkspace
        isGuestLobby={true}
        registrationEnabled={sysConfig?.enableRegistration ?? true}
        onRequestLogin={() => setAuthScreenMode('login')}
        onRequestRegister={() => setAuthScreenMode('register')}
        ratingMode={ratingMode}
        onRatingModeChange={setRatingMode}
        themePref={themePref}
        onCycleTheme={toggleTheme}
      />
    );
  }

  if (showPostSignupClubPrompt && !selectedClub) {
    return (
      <div className="min-h-screen bg-main flex flex-col justify-center px-4">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newClubName.trim()) return;
            setClubError(null);
            try {
              await handleCreateClub(newClubName.trim());
              setNewClubName('');
            } catch (err) {
              setClubError(err instanceof Error ? err.message : 'Không thể tạo CLB.');
            }
          }}
          className="animate-stage-in w-full max-w-md mx-auto ps-card p-6 sm:p-7 space-y-5"
        >
          <div className="space-y-1">
            <h2 className="text-xl font-semibold">Tạo Câu Lạc Bộ của bạn</h2>
            <p className="text-sm text-secondary">
              Xin chào {user.displayName}. Đặt tên CLB đầu tiên để bắt đầu lưu thành viên và quản lý sân.
            </p>
          </div>
          <input
            type="text"
            required
            value={newClubName}
            onChange={(e) => setNewClubName(e.target.value)}
            placeholder="VD: CLB Pickleball Bình Thạnh"
            className="ps-input w-full !min-h-[48px] text-base"
          />
          {clubError && <p className="text-xs text-status-danger">{clubError}</p>}
          <button
            type="submit"
            className="w-full min-h-[48px] ps-btn-primary !rounded-xl flex items-center justify-center gap-1.5 text-sm"
          >
            <Plus className="w-4 h-4" />
            <span>Tạo Câu Lạc Bộ</span>
          </button>
          <button
            type="button"
            onClick={() => setShowPostSignupClubPrompt(false)}
            className="w-full min-h-[46px] ps-btn-secondary !rounded-xl flex items-center justify-center gap-1.5"
          >
            <HomeSimple className="w-4 h-4" />
            <span>Về Menu chính</span>
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-main text-primary pb-10 pb-safe">
      {globalBanner}
      <header className="bg-card border-b border-subtle px-3 sm:px-4 py-2 sticky top-0 z-20">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-1.5 sm:gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                setSettingsCategory(null);
                setCreatingSession(false);
                setNav('menu');
              }}
              title="Về Menu chính"
              className="w-9 h-9 rounded-xl bg-accent text-accent-ink flex items-center justify-center font-semibold text-sm shrink-0 active:scale-95 transition"
            >
              P
            </button>

            {selectedClub ? (
              <div className="min-w-0 flex-1 max-w-[140px] sm:max-w-[230px]">
                <span className="text-[10px] font-medium uppercase tracking-wider text-secondary block leading-none mb-0.5 truncate">
                  CLB đang chọn
                </span>
                <select
                  value={selectedClub.id}
                  onChange={async (e) => {
                    const c = clubs.find((item) => item.id === Number(e.target.value));
                    if (c) await handleSelectClub(c);
                  }}
                  aria-label="Chọn câu lạc bộ"
                  className="w-full min-h-[30px] font-medium text-xs sm:text-sm bg-elevated text-primary border border-subtle rounded-lg px-2 py-0.5 truncate focus:outline-none focus:border-accent"
                >
                  {clubs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="min-w-0">
                <span className="font-semibold text-sm block leading-none">PickleSet</span>
                <span className="text-[11px] text-secondary">Chưa tạo CLB</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setSettingsCategory('account')}
              title="Xem thông tin tài khoản"
              className="min-h-[40px] px-2 sm:px-3 rounded-xl border border-subtle bg-elevated hover:border-strong flex items-center gap-1 text-[11px] sm:text-xs transition"
            >
              <span className="truncate max-w-[104px] sm:max-w-[165px] text-secondary">
                Xin chào, <span className="font-medium text-primary">{user.displayName}</span>
              </span>
              <User className="w-4 h-4 text-accent shrink-0" />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              title={isDarkTheme(themePref) ? 'Chuyển sang Sáng' : 'Chuyển sang Tối'}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-subtle bg-card hover:bg-elevated transition"
            >
              {isDarkTheme(themePref) ? (
                <HalfMoon className="w-4 h-4 text-accent" />
              ) : (
                <SunLight className="w-4 h-4 text-primary" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setSettingsCategory(settingsCategory ? null : 'clubs')}
              aria-label="Cài đặt"
              className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border transition ${
                settingsCategory
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-subtle bg-card hover:bg-elevated'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-3 py-4 sm:p-5">
        {settingsCategory ? (
          <SettingsPage
            user={user}
            clubs={clubs}
            selectedClub={selectedClub}
            initialCategory={settingsCategory}
            themePref={themePref}
            onThemeChange={setThemePref}
            onSelectClub={async (club) => {
              await handleSelectClub(club);
            }}
            onCreateClub={handleCreateClub}
            onDeleteClub={handleDeleteClub}
            onLogout={handleLogout}
            onBack={() => setSettingsCategory(null)}
          />
        ) : (
          <>
            {nav === 'menu' && (
              <ClubLobbyHub
                displayName={user.displayName}
                selectedClub={selectedClub}
                playersCount={players.length}
                sessions={sessions}
                onNavigate={(section) => {
                  setCreatingSession(false);
                  setNav(section);
                }}
                onCreateSession={() => {
                  setCreatingSession(true);
                  setNav('live');
                }}
                onOpenLiveSession={async (sessionId) => {
                  setCreatingSession(false);
                  setNav('live');
                  if (activeSession?.session.id !== sessionId) {
                    try {
                      setActiveSession(await api.getSession(sessionId));
                    } catch {
                      // fallback to current activeSession
                    }
                  }
                }}
              />
            )}

            {nav !== 'menu' && (
              <div className="mb-4 flex items-center justify-between gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (nav === 'live' && creatingSession && activeSession) {
                      setCreatingSession(false);
                      return;
                    }
                    setCreatingSession(false);
                    setNav('menu');
                  }}
                  className="min-h-[44px] px-3 sm:px-3.5 rounded-xl bg-card border border-subtle hover:border-strong hover:bg-elevated text-xs sm:text-sm font-medium text-primary inline-flex items-center gap-1.5 sm:gap-2 active:scale-95 transition shrink-0"
                >
                  <ArrowLeft className="w-4 h-4 text-accent shrink-0" />
                  <span>
                    {nav === 'live' && creatingSession && activeSession
                      ? 'Quay lại sân'
                      : 'Về Menu chính'}
                  </span>
                </button>

                {nav === 'live' && selectedClub && !creatingSession && (
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingSession(false);
                      setNav('history');
                    }}
                    className="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-card border border-subtle hover:border-strong hover:bg-elevated text-xs font-medium text-secondary hover:text-primary inline-flex items-center gap-1 active:scale-95 transition"
                  >
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Lịch sử đấu</span>
                  </button>
                )}

                {nav === 'live' && selectedClub && !creatingSession && (
                  <button
                    type="button"
                    onClick={() => setCreatingSession(true)}
                    className="ps-btn-primary !min-h-[44px] !px-3 sm:!px-4 text-xs sm:text-sm flex items-center gap-1 shrink-0"
                  >
                    <Plus className="w-4 h-4 shrink-0" />
                    <span>Tạo buổi mới</span>
                  </button>
                )}
              </div>
            )}

            {nav === 'live' &&
              (selectedClub ? (
                creatingSession ? (
                  <div key="tab-create-session" className="animate-stage-in">
                    <SessionBuilderPage
                      club={selectedClub}
                      players={players}
                      ratingMode={ratingMode}
                      onPlayerAdded={async () => {
                        setPlayers(await api.listPlayers(selectedClub.id));
                      }}
                      onSessionCreated={async (detail) => {
                        setActiveSession(detail);
                        setSessions(await api.listSessions(selectedClub.id));
                        setCreatingSession(false);
                      }}
                    />
                  </div>
                ) : (
                  <div key="tab-live" className="animate-stage-in space-y-3.5">
                    {/* Quick Session Switcher inside Sân CLB */}
                    {sessions.length > 1 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] text-secondary px-0.5">
                          <span>Các buổi của {selectedClub.name} ({sessions.length})</span>
                          {switchingSessionId !== null && (
                            <span className="text-accent">Đang tải...</span>
                          )}
                        </div>
                        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
                          {sessions.map((s) => {
                            const isSelected = activeSession?.session.id === s.id;
                            const isSwitching = switchingSessionId === s.id;
                            return (
                              <button
                                key={s.id}
                                type="button"
                                disabled={isSwitching}
                                onClick={async () => {
                                  if (isSelected) return;
                                  setSwitchingSessionId(s.id);
                                  try {
                                    const detail = await api.getSession(s.id);
                                    setActiveSession(detail);
                                  } catch {
                                    // keep current session on transient failure
                                  } finally {
                                    setSwitchingSessionId(null);
                                  }
                                }}
                                className={`min-w-[156px] max-w-[210px] px-3 py-2 rounded-xl border text-left transition shrink-0 ${
                                  isSelected
                                    ? 'border-accent-border bg-accent-soft text-primary'
                                    : 'border-subtle bg-card hover:border-strong text-secondary hover:text-primary'
                                }`}
                              >
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${
                                      s.status === 'LIVE'
                                        ? 'bg-status-available animate-live-dot'
                                        : s.status === 'DRAFT'
                                        ? 'bg-status-full'
                                        : 'bg-status-danger'
                                    }`}
                                  />
                                  <span className="text-xs font-medium truncate text-primary">
                                    {s.title}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-2 text-[10px] text-secondary mt-1 tabular-nums">
                                  <span>
                                    {s.status === 'LIVE'
                                      ? 'Đang diễn ra'
                                      : s.status === 'DRAFT'
                                      ? 'Chưa bắt đầu'
                                      : 'Đã chốt'}
                                  </span>
                                  <span>{formatDateDDMMYYYY(s.scheduledStartAt ?? s.createdAt)}</span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {activeSession ? (
                      // Keyed by session.id so switching sessions cleanly resets local timers and modal state.
                      <SessionLivePage
                        key={activeSession.session.id}
                        initialDetail={activeSession}
                        isAdmin={true}
                        clubPlayers={players}
                        onClubRosterChanged={async () => {
                          setPlayers(await api.listPlayers(selectedClub.id));
                        }}
                        onDetailUpdated={(next) => {
                          setActiveSession(next);
                          setSessions((prev) =>
                            prev.map((s) => (s.id === next.session.id ? next.session : s))
                          );
                        }}
                        ratingMode={ratingMode}
                        onRatingModeChange={setRatingMode}
                      />
                    ) : (
                      <div className="ps-card p-8 text-center space-y-3">
                        <Play className="w-9 h-9 text-accent mx-auto" />
                        <p className="text-sm font-medium">Chưa có buổi giao lưu nào</p>
                        <p className="text-xs text-secondary">
                          Tạo buổi mới để điểm danh và xếp cặp.
                        </p>
                        <button
                          type="button"
                          onClick={() => setCreatingSession(true)}
                          className="ps-btn-primary"
                        >
                          Tạo buổi mới ngay
                        </button>
                      </div>
                    )}
                  </div>
                )
              ) : (
                <NoClubEmptyState sectionName="Sân CLB" onCreateClub={handleCreateClub} />
              ))}

            {nav === 'history' &&
              (selectedClub ? (
                <SessionHistoryPage
                  clubId={selectedClub.id}
                  clubName={selectedClub.name}
                  canDeleteAll={selectedClub.myRole === 'HOST'}
                  sessions={sessions}
                  onOpenLiveSession={(detail) => {
                    setActiveSession(detail);
                    setCreatingSession(false);
                    setNav('live');
                  }}
                  onSessionsDeleted={async (deletedIds) => {
                    const [nextSessions, nextPlayers] = await Promise.all([
                      api.listSessions(selectedClub.id),
                      api.listPlayers(selectedClub.id),
                    ]);
                    setSessions(nextSessions);
                    setPlayers(nextPlayers);
                    // If the currently active live session was among those deleted, fall back to the newest remaining one.
                    if (
                      deletedIds === 'ALL' ||
                      (activeSession && deletedIds.includes(activeSession.session.id))
                    ) {
                      if (nextSessions.length > 0) {
                        setActiveSession(await api.getSession(nextSessions[0].id));
                      } else {
                        setActiveSession(null);
                      }
                    }
                  }}
                />
              ) : (
                <NoClubEmptyState sectionName="Lịch sử giao lưu" onCreateClub={handleCreateClub} />
              ))}

            {nav === 'roster' &&
              (selectedClub ? (
                <div key="tab-roster" className="animate-stage-in">
                  <ClubRosterPage
                    club={selectedClub}
                    players={players}
                    admins={admins}
                    ratingMode={ratingMode}
                    onRatingModeChange={setRatingMode}
                    onRefresh={() => loadClubData(selectedClub)}
                  />
                </div>
              ) : (
                <NoClubEmptyState sectionName="Thành viên CLB" onCreateClub={handleCreateClub} />
              ))}

            {nav === 'quiz' && (
              <div key="tab-quiz" className="animate-stage-in">
                <SkillRadarEvaluator
                  embedded
                  enableDupr={sysConfig?.enableDuprRating ?? true}
                />
              </div>
            )}

            {nav === 'quick' && (
              <div key="tab-quick" className="animate-stage-in">
                <QuickLobbyWorkspace
                  isGuestLobby={false}
                  ratingMode={ratingMode}
                  onRatingModeChange={setRatingMode}
                />
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/admin/*"
          element={
            <Suspense
              fallback={
                <div className="min-h-screen bg-main text-primary flex items-center justify-center">
                  <p className="text-sm text-secondary">Đang tải trang quản trị...</p>
                </div>
              }
            >
              <AdminPortalApp />
            </Suspense>
          }
        />
        <Route path="/s/:publicCode" element={<PublicSessionRoute />} />
        <Route path="*" element={<MainApp />} />
      </Routes>
    </BrowserRouter>
  );
}
