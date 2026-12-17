/**
 * Offline-capable Quick Lobby workspace ("Xếp sân lẻ") and unauthenticated Guest landing shell.
 * Runs a 3-step setup wizard (Players -> Courts & Hours -> Review) backed by the pure client-side
 * `localSessionEngine`, persists the active session to `localStorage`, and delegates live court
 * management to `SessionLivePage` in `isStateless` mode with a 10-step snapshot Undo stack.
 */
import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Community,
  ControlSlider,
  Group,
  HalfMoon,
  Label,
  LogIn,
  Minus,
  Plus,
  SunLight,
  Trash,
  WarningTriangle,
  Xmark,
} from 'iconoir-react';
import type { CourtRotationMode, RatingDisplayMode, SessionDetail, SessionMode } from '../types';
import { isDarkTheme, type ThemePreference } from '../theme';
import { SkillRadarEvaluator, SkillSelfCheckModal } from '../components/SkillSelfCheckModal';
import {
  addLocalDropIn,
  completeLocalMatch,
  createInitialLocalSession,
  endLocalSession,
  regenerateLocalMatches,
  resetLocalSession,
  swapLocalPlayer,
  updateLocalParticipant,
  updateLocalScore,
} from '../lib/localSessionEngine';
import { SessionLivePage } from './SessionLivePage';

const LOCAL_STORAGE_KEY = 'pickleset_quick_session_v1';

interface QuickPlayerDraft {
  id: number;
  name: string;
  recRating: number;
  duprRating: number | null;
  courtIdx: number;
}

interface Props {
  isGuestLobby: boolean;
  registrationEnabled?: boolean;
  onRequestLogin?: () => void;
  onRequestRegister?: () => void;
  ratingMode: RatingDisplayMode;
  onRatingModeChange: (m: RatingDisplayMode) => void;
  themePref?: ThemePreference;
  onCycleTheme?: () => void;
}

const DEFAULT_PLAYERS: QuickPlayerDraft[] = [
  { id: 1, name: 'Minh', recRating: 3.5, duprRating: null, courtIdx: 0 },
  { id: 2, name: 'Hùng', recRating: 3.25, duprRating: null, courtIdx: 0 },
  { id: 3, name: 'Tuấn', recRating: 3.0, duprRating: null, courtIdx: 0 },
  { id: 4, name: 'Nam', recRating: 2.75, duprRating: null, courtIdx: 0 },
  { id: 5, name: 'Lan', recRating: 3.1, duprRating: null, courtIdx: 1 },
  { id: 6, name: 'Hải', recRating: 3.4, duprRating: null, courtIdx: 1 },
  { id: 7, name: 'Long', recRating: 2.8, duprRating: null, courtIdx: 1 },
  { id: 8, name: 'Khoa', recRating: 3.75, duprRating: null, courtIdx: 1 },
];

export function QuickLobbyWorkspace({
  isGuestLobby,
  registrationEnabled = true,
  onRequestLogin,
  onRequestRegister,
  ratingMode,
  onRatingModeChange,
  themePref,
  onCycleTheme,
}: Props) {
  // Restore any in-progress quick session from localStorage so accidental page refreshes don't lose matches.
  const [localSession, setLocalSession] = useState<SessionDetail | null>(() => {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as SessionDetail) : null;
    } catch {
      return null;
    }
  });

  const [view, setView] = useState<'home' | 'wizard' | 'quiz'>(() => {
    if (localSession) return 'wizard';
    return isGuestLobby ? 'home' : 'wizard';
  });
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const [title, setTitle] = useState('Buổi giao lưu hôm nay');
  const [mode, setMode] = useState<SessionMode>('OPEN_PLAY');
  const [rotationMode, setRotationMode] = useState<CourtRotationMode>('SHARED_POOL');
  const [durationHours, setDurationHours] = useState(3);
  const [durationInput, setDurationInput] = useState('3');
  const [ratingDrafts, setRatingDrafts] = useState<Record<number, string>>({});
  const [balancedRatio, setBalancedRatio] = useState(70);
  const [courtNames, setCourtNames] = useState<string[]>(['Sân 1', 'Sân 2']);
  const [players, setPlayers] = useState<QuickPlayerDraft[]>(DEFAULT_PLAYERS);
  const [newName, setNewName] = useState('');
  const [newRating, setNewRating] = useState('3.00');
  const [showSkillModal, setShowSkillModal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Keeps up to 10 previous SessionDetail snapshots so every stateless engine action can be undone instantly.
  const [undoStack, setUndoStack] = useState<SessionDetail[]>([]);

  // Mirror every local session mutation into localStorage (or clear it when the user deletes the session).
  useEffect(() => {
    try {
      if (localSession) localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(localSession));
      else localStorage.removeItem(LOCAL_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, [localSession]);

  /** Pushes the current snapshot onto the capped Undo stack before committing a new engine state. */
  function pushSnapshotAndApply(next: SessionDetail) {
    if (localSession) {
      setUndoStack((prev) => [...prev.slice(-9), localSession]);
    }
    setLocalSession(next);
  }

  function stepDuration(nextHours: number) {
    const clamped = Math.max(0.5, Math.min(10, Math.round(nextHours * 2) / 2));
    setDurationHours(clamped);
    setDurationInput(String(clamped));
  }

  function handleDurationTextChange(raw: string) {
    const cleaned = raw.replace(',', '.');
    if (!/^\d*\.?\d*$/.test(cleaned)) return;
    setDurationInput(raw);
    const parsed = parseFloat(cleaned);
    if (!Number.isNaN(parsed) && parsed >= 0.5 && parsed <= 10) {
      setDurationHours(parsed);
    }
  }

  function handleDurationBlur() {
    const parsed = parseFloat(durationInput.replace(',', '.'));
    if (Number.isNaN(parsed) || parsed < 0.5) {
      setDurationInput(String(durationHours));
      return;
    }
    const clamped = Math.max(0.5, Math.min(10, Math.round(parsed * 10) / 10));
    setDurationHours(clamped);
    setDurationInput(String(clamped));
  }

  function handlePlayerRatingInput(playerId: number, raw: string) {
    const cleaned = raw.replace(',', '.');
    if (!/^\d*\.?\d*$/.test(cleaned)) return;
    setRatingDrafts((prev) => ({ ...prev, [playerId]: raw }));
    const parsed = parseFloat(cleaned);
    if (!Number.isNaN(parsed) && parsed >= 1.0 && parsed <= 8.0) {
      setPlayers((prev) =>
        prev.map((item) => (item.id === playerId ? { ...item, recRating: parsed } : item))
      );
    }
  }

  function handlePlayerRatingBlur(playerId: number) {
    const raw = ratingDrafts[playerId];
    if (raw !== undefined) {
      const parsed = parseFloat(raw.replace(',', '.'));
      if (!Number.isNaN(parsed)) {
        const clamped = Math.max(1.5, Math.min(6.5, Math.round(parsed * 100) / 100));
        setPlayers((prev) =>
          prev.map((item) => (item.id === playerId ? { ...item, recRating: clamped } : item))
        );
      }
      setRatingDrafts((prev) => {
        const next = { ...prev };
        delete next[playerId];
        return next;
      });
    }
  }

  const maxCourts = 4;
  const hardMaxPlayers = courtNames.length * 10;
  const softRecommended = courtNames.length * 8;

  function handleAddCourt() {
    if (courtNames.length >= maxCourts) return;
    setCourtNames([...courtNames, `Sân ${courtNames.length + 1}`]);
  }

  function handleRemoveCourt(idx: number) {
    if (courtNames.length <= 1) return;
    const nextCourts = courtNames.filter((_, i) => i !== idx);
    setCourtNames(nextCourts);
    const nextCap = nextCourts.length * 10;
    if (players.length > nextCap) {
      setPlayers(players.slice(0, nextCap));
    }
  }

  function handleAddPlayer() {
    if (!newName.trim()) return;
    if (players.length >= maxCourts * 10) {
      setError(`Chế độ xếp lẻ hỗ trợ tối đa ${maxCourts * 10} người (4 sân).`);
      return;
    }
    setError(null);
    const nextId = players.reduce((m, p) => Math.max(m, p.id), 0) + 1;
    setPlayers([
      ...players,
      {
        id: nextId,
        name: newName.trim(),
        recRating: Math.max(1.0, Math.min(8.0, parseFloat(newRating) || 3.0)),
        duprRating: null,
        courtIdx: 0,
      },
    ]);
    setNewName('');
  }

  /** Validates minimum 4 players and auto-expands court count if needed to stay within 10 players/court. */
  function goToStep2() {
    if (players.length < 4) {
      setError('Cần ít nhất 4 người chơi để ghép cặp đánh đôi.');
      return;
    }
    setError(null);
    const minCourtsNeeded = Math.min(maxCourts, Math.max(1, Math.ceil(players.length / 10)));
    if (courtNames.length < minCourtsNeeded) {
      const expanded = Array.from({ length: minCourtsNeeded }, (_, i) => courtNames[i] ?? `Sân ${i + 1}`);
      setCourtNames(expanded);
    }
    setStep(2);
  }

  function goToStep3() {
    if (players.length > hardMaxPlayers) {
      setError(`${courtNames.length} sân chỉ tối đa ${hardMaxPlayers} người (10 người/sân). Hãy thêm sân hoặc bớt người.`);
      return;
    }
    setError(null);
    setStep(3);
  }

  /** Generates the initial round-robin schedule locally and switches into the live coordinator view. */
  function handleStartQuickSession() {
    setError(null);
    try {
      const created = createInitialLocalSession({
        title: title.trim() || (mode === 'OPEN_PLAY' ? 'Buổi xé vé hôm nay' : 'Buổi CLB hôm nay'),
        mode,
        courtRotationMode: rotationMode,
        durationMinutes: Math.round(durationHours * 60),
        balancedRatio,
        courtNames,
        players,
      });
      setUndoStack([]);
      setLocalSession(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xếp lịch.');
    }
  }

  function handleDeleteQuickSession() {
    if (!confirm('Xóa buổi xếp lẻ hiện tại? Bạn sẽ quay lại bước thiết lập mới.')) return;
    setLocalSession(null);
    setUndoStack([]);
    setStep(1);
    setView(isGuestLobby ? 'home' : 'wizard');
  }

  const wizardBody = (
    <div className="space-y-6">
      {/* HOME LANDING (Guest Lobby) */}
      {isGuestLobby && view === 'home' && !localSession && (
        <div className="animate-stage-in space-y-6 pt-2">
          <div className="ps-card p-6 sm:p-8 space-y-5">
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight leading-snug">
              Ghép cặp đôi Pickleball cân kèo & đánh bền sức nhất
            </h1>
            <p className="text-sm sm:text-base text-secondary leading-relaxed">
              Xếp kèo cân trình tới 4 sân trong 3 bước, hoặc đo nhanh trình độ của bạn.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setStep(1);
                  setView('wizard');
                }}
                className="min-h-[76px] p-4 rounded-2xl bg-accent hover:bg-accent-hover text-accent-ink text-left flex items-center justify-between gap-3 active:scale-[0.98] transition"
              >
                <div>
                  <p className="text-base font-semibold">Xếp sân lẻ ngay</p>
                  <p className="text-xs opacity-80 mt-0.5">Tối đa 4 sân · 10 người/sân</p>
                </div>
                <ArrowRight className="w-5 h-5 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => setView('quiz')}
                className="min-h-[76px] p-4 rounded-2xl border border-subtle bg-elevated text-primary hover:border-strong text-left flex items-center justify-between gap-3 active:scale-[0.98] transition"
              >
                <div>
                  <p className="text-base font-semibold">Bạn thực sự mấy chấm?</p>
                  <p className="text-xs text-secondary mt-0.5">Đo trình 5 kỹ thuật & DUPR ước lượng</p>
                </div>
                <ArrowRight className="w-5 h-5 text-secondary shrink-0" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* QUIZ VIEW */}
      {view === 'quiz' && !localSession && (
        <div className="animate-stage-in space-y-4">
          <button
            type="button"
            onClick={() => setView(isGuestLobby ? 'home' : 'wizard')}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-secondary hover:text-primary"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{isGuestLobby ? 'Quay lại trang chính' : 'Quay lại Xếp sân lẻ'}</span>
          </button>
          <SkillRadarEvaluator embedded />
        </div>
      )}

      {/* ACTIVE QUICK SESSION LIVE VIEW */}
      {localSession && (
        <div className="animate-stage-in space-y-4">
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-sm font-medium text-accent">
              {localSession.session.mode === 'OPEN_PLAY'
                ? 'Buổi Xé Vé đang diễn ra'
                : 'Buổi Sân CLB đang diễn ra'}
            </span>
            <button
              type="button"
              onClick={handleDeleteQuickSession}
              className="min-h-[38px] px-3 rounded-xl border border-status-danger/30 bg-status-danger-bg text-status-danger text-xs font-medium flex items-center gap-1.5 active:scale-95 transition"
            >
              <Trash className="w-3.5 h-3.5" />
              <span>Xóa buổi này</span>
            </button>
          </div>

          <SessionLivePage
            initialDetail={localSession}
            externalDetail={localSession}
            isAdmin={true}
            isStateless={true}
            canUndoExternal={undoStack.length > 0}
            onUndoExternal={() => {
              if (undoStack.length === 0) return;
              const prev = undoStack[undoStack.length - 1];
              setUndoStack((s) => s.slice(0, -1));
              setLocalSession(prev);
            }}
            onRequestLogin={onRequestLogin}
            localHandlers={{
              completeMatch: (matchId, sA, sB) =>
                pushSnapshotAndApply(completeLocalMatch(localSession, matchId, sA, sB)),
              updateScore: (matchId, sA, sB) =>
                pushSnapshotAndApply(updateLocalScore(localSession, matchId, sA, sB)),
              regenerate: () => pushSnapshotAndApply(regenerateLocalMatches(localSession)),
              swapPlayer: (matchId, outPid, inPid) =>
                pushSnapshotAndApply(swapLocalPlayer(localSession, matchId, outPid, inPid)),
              addDropIn: (name, rating) =>
                pushSnapshotAndApply(addLocalDropIn(localSession, name, rating)),
              updateParticipant: (pid, patch) =>
                pushSnapshotAndApply(updateLocalParticipant(localSession, pid, patch)),
              endSession: () => pushSnapshotAndApply(endLocalSession(localSession)),
              resetSession: () => {
                setUndoStack([]);
                setLocalSession(resetLocalSession(localSession));
              },
            }}
            ratingMode={ratingMode}
            onRatingModeChange={onRatingModeChange}
          />
        </div>
      )}

      {/* 3-STEP CENTERED ANIMATED WIZARD */}
      {view === 'wizard' && !localSession && (
        <div className="min-h-[68vh] flex flex-col justify-center space-y-5">
          <div className="flex items-center justify-between gap-2">
            {isGuestLobby ? (
              <button
                type="button"
                onClick={() => setView('home')}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-secondary hover:text-primary"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Trang chính</span>
              </button>
            ) : (
              <h2 className="text-lg font-semibold">Xếp sân lẻ nhanh</h2>
            )}

            <button
              type="button"
              onClick={() => setView('quiz')}
              className="ps-btn-secondary !min-h-[38px] text-xs flex items-center gap-1.5"
            >
              <ControlSlider className="w-3.5 h-3.5 text-accent" />
              <span>Test đo trình</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
            {[
              { id: 1 as const, label: '1. Người' },
              { id: 2 as const, label: '2. Sân & Giờ' },
              { id: 3 as const, label: '3. Xem lại' },
            ].map((item) => {
              const active = step === item.id;
              const done = step > item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id < step) setStep(item.id);
                  }}
                  className={`min-h-[44px] px-2 sm:px-3 rounded-xl text-xs sm:text-sm font-medium flex items-center justify-center gap-1 border transition ${
                    active
                      ? 'bg-accent text-accent-ink border-accent'
                      : done
                      ? 'bg-accent-soft text-accent border-accent-border'
                      : 'bg-card text-secondary border-subtle'
                  }`}
                >
                  {done && <Check className="w-3.5 h-3.5 shrink-0" />}
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* STEP 1 */}
          {step === 1 && (
            <div key="step-1" className="animate-slide-center ps-card p-5 sm:p-6 space-y-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-lg font-semibold flex items-center gap-2">
                    <Group className="w-5 h-5 text-accent" />
                    <span>Thêm người chơi & Trình độ</span>
                  </h3>
                  <p className="text-xs sm:text-sm text-secondary mt-0.5 tabular-nums">
                    {players.length} người · Cần 4–40 người (tối đa 4 sân)
                  </p>
                </div>
                {players.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPlayers([])}
                    className="text-xs text-secondary hover:text-status-danger"
                  >
                    Xóa hết
                  </button>
                )}
              </div>

              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddPlayer();
                    }
                  }}
                  placeholder="Tên người chơi..."
                  className="ps-input flex-1 !min-h-[48px] text-base"
                />
                <div className="flex gap-2 w-full sm:w-auto">
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.05"
                    min="1.5"
                    max="6.5"
                    value={newRating}
                    onChange={(e) => setNewRating(e.target.value)}
                    aria-label="Trình độ người chơi"
                    className="ps-input w-24 !min-h-[48px] text-base font-medium tabular-nums text-center"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSkillModal(true)}
                    title="Tự chấm trình 5 kỹ thuật"
                    className="ps-btn-secondary !min-h-[48px] !px-3.5 text-accent"
                  >
                    <ControlSlider className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleAddPlayer}
                    className="ps-btn-primary !min-h-[48px] flex-1 sm:flex-none flex items-center justify-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Thêm</span>
                  </button>
                </div>
              </div>

              <div className="divide-y divide-subtle max-h-80 overflow-y-auto pr-1">
                {players.map((p, idx) => (
                  <div key={p.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 text-xs text-muted tabular-nums">{idx + 1}.</span>
                      <span className="text-sm sm:text-base font-medium truncate">{p.name}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={ratingDrafts[p.id] ?? String(p.recRating)}
                        onChange={(e) => handlePlayerRatingInput(p.id, e.target.value)}
                        onBlur={() => handlePlayerRatingBlur(p.id)}
                        aria-label={`Trình ${p.name}`}
                        className="w-20 min-h-[42px] px-2 rounded-xl border border-subtle bg-main text-sm font-medium tabular-nums text-center"
                      />
                      <button
                        type="button"
                        onClick={() => setPlayers(players.filter((item) => item.id !== p.id))}
                        aria-label={`Xóa ${p.name}`}
                        className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-muted hover:text-status-danger hover:bg-status-danger-bg transition"
                      >
                        <Trash className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-status-danger-bg border border-status-danger/30 text-xs text-status-danger font-medium">
                  {error}
                </div>
              )}

              <button
                type="button"
                onClick={goToStep2}
                className="w-full min-h-[50px] ps-btn-primary !rounded-2xl text-sm flex items-center justify-center gap-2"
              >
                <span>Xong — Chọn số sân & số giờ</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* STEP 2 */}
          {step === 2 && (
            <div key="step-2" className="animate-slide-center ps-card p-5 sm:p-6 space-y-5">
              <div>
                <h3 className="text-lg font-semibold flex items-center gap-2">
                  <Clock className="w-5 h-5 text-accent" />
                  <span>Chọn số sân, số giờ & Hình thức</span>
                </h3>
                <p className="text-xs sm:text-sm text-secondary mt-0.5">
                  Đang có {players.length} người · Tối đa 4 sân (10 người/sân).
                </p>
              </div>

              <div className="space-y-2">
                <label className="block text-sm font-medium">Hình thức buổi chơi</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setMode('OPEN_PLAY')}
                    className={`min-h-[56px] px-4 py-2.5 rounded-2xl border text-left flex items-center gap-3 transition ${
                      mode === 'OPEN_PLAY'
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-subtle bg-card hover:bg-elevated'
                    }`}
                  >
                    <Label className="w-5 h-5 shrink-0" />
                    <div>
                      <p className="text-sm font-medium">Xé vé</p>
                      <p className={`text-[11px] ${mode === 'OPEN_PLAY' ? 'opacity-80' : 'text-secondary'}`}>
                        Có tick thu vé từng người
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMode('CLUB')}
                    className={`min-h-[56px] px-4 py-2.5 rounded-2xl border text-left flex items-center gap-3 transition ${
                      mode === 'CLUB'
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-subtle bg-card hover:bg-elevated'
                    }`}
                  >
                    <Community className="w-5 h-5 shrink-0" />
                    <div>
                      <p className="text-sm font-medium">Sân CLB</p>
                      <p className={`text-[11px] ${mode === 'CLUB' ? 'opacity-80' : 'text-secondary'}`}>
                        Giao lưu nội bộ / nhóm quen
                      </p>
                    </div>
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-sm font-medium">
                    Số sân ({courtNames.length}/{maxCourts} sân · tối đa {hardMaxPlayers} người)
                  </label>
                  {courtNames.length < maxCourts && (
                    <button
                      type="button"
                      onClick={handleAddCourt}
                      className="min-h-[40px] px-3 rounded-xl border border-subtle text-xs font-medium flex items-center gap-1 hover:bg-elevated shrink-0"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Thêm sân</span>
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {courtNames.map((cn, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={cn}
                        onChange={(e) => {
                          const copy = [...courtNames];
                          copy[idx] = e.target.value;
                          setCourtNames(copy);
                        }}
                        className="ps-input w-full !min-h-[44px]"
                      />
                      {courtNames.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveCourt(idx)}
                          aria-label="Xóa sân"
                          className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl text-muted hover:text-status-danger hover:bg-status-danger-bg/50"
                        >
                          <Xmark className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1.5">Thời lượng chơi (giờ)</label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => stepDuration(durationHours - 0.5)}
                      disabled={durationHours <= 0.5}
                      aria-label="Giảm 0.5 giờ"
                      className="ps-btn-secondary !min-h-[46px] !min-w-[46px] !px-0 flex items-center justify-center shrink-0"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={durationInput}
                      onChange={(e) => handleDurationTextChange(e.target.value)}
                      onBlur={handleDurationBlur}
                      aria-label="Thời lượng chơi tính theo giờ"
                      className="ps-input w-full !min-h-[46px] text-base text-center font-medium tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => stepDuration(durationHours + 0.5)}
                      disabled={durationHours >= 10}
                      aria-label="Tăng 0.5 giờ"
                      className="ps-btn-secondary !min-h-[46px] !min-w-[46px] !px-0 flex items-center justify-center shrink-0"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1.5">
                    Tỉ lệ Cân trình / Kéo trình:{' '}
                    <span className="text-accent tabular-nums">
                      {balancedRatio}/{100 - balancedRatio}
                    </span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={10}
                    value={balancedRatio}
                    onChange={(e) => setBalancedRatio(parseInt(e.target.value, 10))}
                    style={{ accentColor: 'var(--accent-primary)' }}
                    className="w-full mt-3"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-sm font-medium">Kiểu xoay tua sân</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setRotationMode('SHARED_POOL')}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs sm:text-sm font-medium transition ${
                      rotationMode === 'SHARED_POOL'
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-subtle hover:bg-elevated'
                    }`}
                  >
                    Xoay tua chung cụm sân
                  </button>
                  <button
                    type="button"
                    onClick={() => setRotationMode('PER_COURT')}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs sm:text-sm font-medium transition ${
                      rotationMode === 'PER_COURT'
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-subtle hover:bg-elevated'
                    }`}
                  >
                    Chia riêng từng sân
                  </button>
                </div>
              </div>

              {players.length > softRecommended && (
                <div className="p-3 rounded-xl bg-status-playing-bg border border-status-playing/30 flex items-start gap-2 text-xs text-status-playing">
                  <WarningTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Đang có {players.length} người trên {courtNames.length} sân. Đẹp nhất ≤ {softRecommended} người (tối đa {hardMaxPlayers} người).
                  </span>
                </div>
              )}

              {error && (
                <div className="p-3 rounded-xl bg-status-danger-bg border border-status-danger/30 text-xs text-status-danger font-medium">
                  {error}
                </div>
              )}

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="min-h-[50px] px-5 ps-btn-secondary !rounded-2xl flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Quay lại</span>
                </button>
                <button
                  type="button"
                  onClick={goToStep3}
                  className="flex-1 min-h-[50px] ps-btn-primary !rounded-2xl text-sm flex items-center justify-center gap-2"
                >
                  <span>Xong — Xem lại thông tin</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 3 */}
          {step === 3 && (
            <div key="step-3" className="animate-slide-center ps-card p-5 sm:p-6 space-y-5">
              <div>
                <h3 className="text-lg font-semibold">Xem lại & Chỉnh sửa trực tiếp</h3>
                <p className="text-xs sm:text-sm text-secondary mt-0.5">
                  Kiểm tra nhanh thông số buổi chơi — bạn có thể sửa trực tiếp ngay tại đây trước khi xếp lịch.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-secondary mb-1">Tên buổi chơi</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="ps-input w-full"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-secondary mb-1">Số giờ</label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => stepDuration(durationHours - 0.5)}
                        disabled={durationHours <= 0.5}
                        aria-label="Giảm 0.5 giờ"
                        className="ps-btn-secondary !min-h-[46px] !min-w-[44px] !px-0 flex items-center justify-center shrink-0"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={durationInput}
                        onChange={(e) => handleDurationTextChange(e.target.value)}
                        onBlur={handleDurationBlur}
                        aria-label="Số giờ chơi"
                        className="ps-input w-full text-center font-medium tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => stepDuration(durationHours + 0.5)}
                        disabled={durationHours >= 10}
                        aria-label="Tăng 0.5 giờ"
                        className="ps-btn-secondary !min-h-[46px] !min-w-[44px] !px-0 flex items-center justify-center shrink-0"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-secondary mb-1">Hình thức</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setMode('OPEN_PLAY')}
                        className={`min-h-[46px] rounded-xl text-xs font-medium border transition ${
                          mode === 'OPEN_PLAY'
                            ? 'bg-accent text-accent-ink border-accent'
                            : 'border-subtle'
                        }`}
                      >
                        Xé vé
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('CLUB')}
                        className={`min-h-[46px] rounded-xl text-xs font-medium border transition ${
                          mode === 'CLUB' ? 'bg-accent text-accent-ink border-accent' : 'border-subtle'
                        }`}
                      >
                        Sân CLB
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5 p-3.5 rounded-2xl ps-subtle text-center">
                <div>
                  <p className="text-[11px] text-secondary">Số người</p>
                  <p className="text-xl font-semibold text-accent tabular-nums">{players.length}</p>
                </div>
                <div>
                  <p className="text-[11px] text-secondary">Số sân</p>
                  <p className="text-xl font-semibold tabular-nums">{courtNames.length}</p>
                </div>
                <div>
                  <p className="text-[11px] text-secondary">Cân / Kéo</p>
                  <p className="text-xl font-semibold tabular-nums">
                    {balancedRatio}/{100 - balancedRatio}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-secondary">
                    Danh sách người chơi ({players.length}/{hardMaxPlayers})
                  </span>
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="text-xs font-medium text-accent hover:underline"
                  >
                    Thêm người
                  </button>
                </div>
                <div className="divide-y divide-subtle max-h-56 overflow-y-auto pr-1">
                  {players.map((p) => (
                    <div key={p.id} className="py-2 flex items-center justify-between gap-2">
                      <span className="text-sm font-medium truncate flex-1">{p.name}</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={ratingDrafts[p.id] ?? String(p.recRating)}
                          onChange={(e) => handlePlayerRatingInput(p.id, e.target.value)}
                          onBlur={() => handlePlayerRatingBlur(p.id)}
                          aria-label={`Trình ${p.name}`}
                          className="w-20 min-h-[40px] px-2 rounded-xl border border-subtle bg-main text-xs font-medium tabular-nums text-center"
                        />
                        {rotationMode === 'PER_COURT' && (
                          <select
                            value={p.courtIdx}
                            onChange={(e) =>
                              setPlayers(
                                players.map((item) =>
                                  item.id === p.id ? { ...item, courtIdx: parseInt(e.target.value, 10) } : item
                                )
                              )
                            }
                            className="min-h-[40px] px-2 rounded-xl border border-subtle bg-card text-xs"
                          >
                            {courtNames.map((cn, idx) => (
                              <option key={idx} value={idx}>
                                {cn}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          onClick={() => setPlayers(players.filter((item) => item.id !== p.id))}
                          aria-label={`Xóa ${p.name}`}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-muted hover:text-status-danger hover:bg-status-danger-bg/50"
                        >
                          <Trash className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-status-danger-bg border border-status-danger/30 text-xs text-status-danger font-medium">
                  {error}
                </div>
              )}

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="min-h-[50px] px-5 ps-btn-secondary !rounded-2xl flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Sửa sân/giờ</span>
                </button>
                <button
                  type="button"
                  onClick={handleStartQuickSession}
                  className="flex-1 min-h-[50px] ps-btn-primary !rounded-2xl text-sm"
                >
                  Xếp lịch thi đấu
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {showSkillModal && (
        <SkillSelfCheckModal
          onApply={(val) => {
            setNewRating(val.toFixed(2));
            setShowSkillModal(false);
          }}
          onClose={() => setShowSkillModal(false)}
        />
      )}
    </div>
  );

  if (!isGuestLobby) {
    return <div className="max-w-2xl mx-auto">{wizardBody}</div>;
  }

  return (
    <div className="min-h-screen bg-main text-primary pb-14 pb-safe">
      <header className="bg-card border-b border-subtle px-3 sm:px-4 py-2.5 sticky top-0 z-30">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              if (!localSession) setView('home');
            }}
            className="flex items-center gap-2 text-left min-w-0"
          >
            <div className="w-9 h-9 rounded-xl bg-accent text-accent-ink flex items-center justify-center font-semibold text-base shrink-0">
              P
            </div>
            <div className="min-w-0">
              <span className="font-semibold text-sm block leading-none">PickleSet</span>
              <span className="text-[11px] text-secondary truncate block mt-0.5">
                Xếp đôi & Đo trình
              </span>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {onCycleTheme && (
              <button
                type="button"
                onClick={onCycleTheme}
                title="Đổi chế độ Sáng / Tối"
                aria-label="Đổi chế độ Sáng / Tối"
                className="min-h-[40px] min-w-[40px] px-2 sm:px-2.5 rounded-xl border border-subtle bg-card hover:bg-elevated flex items-center justify-center gap-1.5 text-xs font-medium"
              >
                {isDarkTheme(themePref) ? (
                  <HalfMoon className="w-4 h-4 text-accent" />
                ) : (
                  <SunLight className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">
                  {isDarkTheme(themePref) ? 'Tối' : 'Sáng'}
                </span>
              </button>
            )}
            {onRequestLogin && (
              <button
                type="button"
                onClick={onRequestLogin}
                className="ps-btn-secondary !min-h-[40px] !px-2.5 sm:!px-3.5 text-xs flex items-center gap-1"
              >
                <LogIn className="w-3.5 h-3.5 hidden sm:block" />
                <span>Đăng nhập</span>
              </button>
            )}
            {registrationEnabled && onRequestRegister && (
              <button
                type="button"
                onClick={onRequestRegister}
                className="ps-btn-primary !min-h-[40px] !px-3 sm:!px-3.5 text-xs"
              >
                Đăng ký
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-3 py-4 sm:p-6">{wizardBody}</main>
    </div>
  );
}
