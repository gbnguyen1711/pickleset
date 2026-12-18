/**
 * Live single-court coordinator, schedule/score board, and end-of-session summary page
 * for PickleSet club sessions (4-10 players, Golden Cycle + Infinite Loop).
 * Operates in two modes:
 * 1. Authenticated Club Admin (`isAdmin`): mutates backend via `api.*` and polls every 25s.
 * 2. Public Spectator (`!isAdmin` with `publicCode`): read-only view refreshed every 15s.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Calculator,
  Check,
  CheckCircle,
  Clock,
  Community,
  Copy,
  Download,
  EditPencil,
  Minus,
  Plus,
  Refresh,
  Restart,
  ShareAndroid,
  TriangleFlag,
  Undo,
  Xmark,
} from 'iconoir-react';
import { api } from '../api';
import {
  describeArrivalOffset,
  describeStartComparison,
  formatRating,
  formatSessionDateTime,
  formatTimeHHMM,
  getVietnamNowParts,
  type MatchView,
  type ParticipantView,
  type PlayerSessionStatus,
  type RatingDisplayMode,
  type SessionDetail,
} from '../types';
import { PlayerNameWithBadges } from '../components/PlayerNameWithBadges';
import { downloadSessionSummaryPng } from '../lib/canvasExport';

type UndoAction = { kind: 'COMPLETE_MATCH'; matchId: number };

interface Props {
  initialDetail?: SessionDetail;
  publicCode?: string;
  isAdmin: boolean;
  onDetailUpdated?: (next: SessionDetail) => void;
  ratingMode: RatingDisplayMode;
  onRatingModeChange: (mode: RatingDisplayMode) => void;
}

/** Formats elapsed match time (`MM:SS`) from `startedAt` against the 1-second UI clock tick. */
function formatElapsed(startedAt?: string | null, nowMs?: number): string | null {
  if (!startedAt || !nowMs) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(startedAt).getTime()) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** Formats a completed match's start-to-end time range and total duration in Vietnam time. */
function formatCompletedTimeAndDuration(
  startedAt?: string | null,
  completedAt?: string | null
): string | null {
  if (!completedAt) return null;
  const endStr = formatTimeHHMM(completedAt);
  if (!startedAt) return `Xong ${endStr}`;
  const startMs = new Date(startedAt).getTime();
  const endMs = new Date(completedAt).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return `Xong ${endStr}`;
  const startStr = formatTimeHHMM(startedAt);
  const diffSec = Math.max(0, Math.round((endMs - startMs) / 1000));
  let dur: string;
  if (diffSec < 60) {
    dur = `${diffSec} giây`;
  } else {
    const totalMins = Math.round(diffSec / 60);
    if (totalMins < 60) {
      dur = `${totalMins} phút`;
    } else {
      const h = Math.floor(totalMins / 60);
      const m = totalMins % 60;
      dur = m > 0 ? `${h}g ${m}p` : `${h} giờ`;
    }
  }
  return `${startStr} – ${endStr} · ${dur}`;
}

export function SessionLivePage({
  initialDetail,
  publicCode,
  isAdmin,
  onDetailUpdated,
  ratingMode,
  onRatingModeChange,
}: Props) {
  const [detail, setDetail] = useState<SessionDetail | null>(initialDetail ?? null);

  const [tab, setTab] = useState<'courts' | 'matches' | 'stats'>(() =>
    initialDetail?.session.status === 'ENDED' ? 'stats' : 'courts'
  );
  const [matchFilter, setMatchFilter] = useState<'QUEUED' | 'PLAYING' | 'COMPLETED'>(() =>
    initialDetail?.session.status === 'ENDED' ? 'COMPLETED' : 'PLAYING'
  );
  const [scoreModalMatch, setScoreModalMatch] = useState<MatchView | null>(null);
  const [scoreA, setScoreA] = useState('15');
  const [scoreB, setScoreB] = useState('11');

  const [undoStack, setUndoStack] = useState<UndoAction[]>([]);
  const [showEndConfirm, setShowEndConfirm] = useState(false);

  // Cost splitter state (local-only, capped at 9,999,999 VND)
  const [showCostCalc, setShowCostCalc] = useState(() => initialDetail?.session.status === 'ENDED');
  const [courtFee, setCourtFee] = useState('600000');
  const [ballFee, setBallFee] = useState('0');
  const [splitCount, setSplitCount] = useState<number | null>(null);
  const [paidIds, setPaidIds] = useState<Set<number>>(new Set());

  const [showAttendanceModal, setShowAttendanceModal] = useState(false);
  const [draftAttendance, setDraftAttendance] = useState<Record<number, 'ABSENT' | 'READY' | 'LEFT'>>({});
  const [attendanceModalError, setAttendanceModalError] = useState<string | null>(null);
  const [cancelModal, setCancelModal] = useState<{ match: MatchView; countMatch: boolean | null } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const busyRef = useRef(false);
  busyRef.current = busy;
  const refreshingRef = useRef(false);

  function applyDetail(next: SessionDetail) {
    setDetail(next);
    onDetailUpdated?.(next);
  }

  async function refresh() {
    if (busyRef.current || refreshingRef.current) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    refreshingRef.current = true;
    try {
      const next =
        publicCode && !isAdmin
          ? await api.getPublicSession(publicCode)
          : detail
          ? await api.getSession(detail.session.id)
          : publicCode
          ? await api.getPublicSession(publicCode)
          : null;
      if (next && !busyRef.current) applyDetail(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được dữ liệu sân.');
    } finally {
      refreshingRef.current = false;
    }
  }

  // Visibility-aware polling
  useEffect(() => {
    if (!detail && publicCode) refresh();
    const intervalMs = isAdmin ? 25000 : 15000;
    const timer = setInterval(() => {
      if (!document.hidden && !busyRef.current) refresh();
    }, intervalMs);
    const onVisibility = () => {
      if (!document.hidden && !busyRef.current) refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicCode, isAdmin]);

  // 1-second clock tick drives the live `MM:SS` elapsed timer while active
  useEffect(() => {
    if (detail?.session.status === 'ENDED') return;
    const tick = setInterval(() => {
      if (!document.hidden) setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(tick);
  }, [detail?.session.status]);

  // Once a session ends, automatically pivot to the summary tab
  useEffect(() => {
    if (detail?.session.status === 'ENDED') {
      if (tab === 'courts') setTab('stats');
      setMatchFilter('COMPLETED');
    }
  }, [detail?.session.status, tab]);

  if (!detail) {
    return (
      <div className="p-8 text-center text-sm text-secondary">
        {error ? error : 'Đang tải bảng đấu...'}
      </div>
    );
  }

  const isEnded = detail.session.status === 'ENDED';
  const isDraft = detail.session.status === 'DRAFT' && detail.matches.length === 0;
  const scheduledIso = detail.session.scheduledStartAt ?? detail.session.createdAt;
  const vnNow = getVietnamNowParts(nowMs);
  const startComp = describeStartComparison(scheduledIso, nowMs);
  const targetScore = detail.session.targetScore ?? 11;
  const defaultWinScore = String(targetScore);
  const defaultLoseScore = targetScore >= 15 ? '11' : '8';
  const court = detail.courts[0] ?? { id: 0, name: 'Sân 1', displayOrder: 1 };
  const canUndo = undoStack.length > 0;

  const participantById = new Map<number, ParticipantView>(
    detail.participants.map((p) => [p.playerId, p])
  );
  const presentCount = detail.participants.filter(
    (p) => p.status !== 'ABSENT' && p.status !== 'LEFT'
  ).length;
  const playingPlayerIds = new Set<number>();
  for (const m of detail.matches) {
    if (m.status === 'PLAYING') {
      playingPlayerIds.add(m.teamAP1.id);
      playingPlayerIds.add(m.teamAP2.id);
      playingPlayerIds.add(m.teamBP1.id);
      playingPlayerIds.add(m.teamBP2.id);
    }
  }

  // Chronological 1-based match numbering ("Trận 1", "Trận 2", ...)
  const completedAsc = detail.matches
    .filter((m) => m.status === 'COMPLETED')
    .sort((a, b) => {
      const ta = a.completedAt ? new Date(a.completedAt).getTime() : 0;
      const tb = b.completedAt ? new Date(b.completedAt).getTime() : 0;
      return ta - tb || a.roundOrder - b.roundOrder || a.id - b.id;
    });
  const playingMatchesList = detail.matches
    .filter((m) => m.status === 'PLAYING')
    .sort((a, b) => a.roundOrder - b.roundOrder || a.id - b.id);
  const queuedMatches = detail.matches
    .filter((m) => m.status === 'QUEUED')
    .sort((a, b) => a.roundOrder - b.roundOrder || a.id - b.id);
  const completedMatchesList = [...completedAsc].reverse();

  const matchNumberById = new Map<number, number>();
  [...completedAsc, ...playingMatchesList, ...queuedMatches].forEach((m, idx) => {
    matchNumberById.set(m.id, idx + 1);
  });

  const playing = playingMatchesList[0];
  const nextUp = queuedMatches[0];
  const elapsed = playing ? formatElapsed(playing.startedAt, nowMs) : null;

  function normalizeAttendanceChoice(status: PlayerSessionStatus): 'ABSENT' | 'READY' | 'LEFT' {
    if (status === 'ABSENT') return 'ABSENT';
    if (status === 'LEFT') return 'LEFT';
    return 'READY';
  }

  function openAttendanceModal() {
    if (!detail) return;
    const nextMap: Record<number, 'ABSENT' | 'READY' | 'LEFT'> = {};
    for (const p of detail.participants) {
      nextMap[p.playerId] = normalizeAttendanceChoice(p.status);
    }
    setDraftAttendance(nextMap);
    setAttendanceModalError(null);
    setShowAttendanceModal(true);
  }

  function handleMarkAllPresent() {
    if (!detail) return;
    setAttendanceModalError(null);
    setDraftAttendance((prev) => {
      const next = { ...prev };
      const hasAnyAbsent = detail.participants.some(
        (p) => (prev[p.playerId] ?? normalizeAttendanceChoice(p.status)) === 'ABSENT'
      );
      for (const p of detail.participants) {
        const cur = prev[p.playerId] ?? normalizeAttendanceChoice(p.status);
        if (hasAnyAbsent) {
          if (cur === 'ABSENT') next[p.playerId] = 'READY';
        } else {
          next[p.playerId] = 'READY';
        }
      }
      return next;
    });
  }

  function handleSelectAttendanceChoice(
    p: ParticipantView,
    targetChoice: 'ABSENT' | 'READY' | 'LEFT'
  ) {
    if (playingPlayerIds.has(p.playerId) && (targetChoice === 'LEFT' || targetChoice === 'ABSENT')) {
      setAttendanceModalError(
        `${p.name} đang đánh ở ${court.name} — vui lòng tick xong trận hoặc hủy cặp đấu trước.`
      );
      return;
    }
    if (targetChoice === 'ABSENT' && p.matchesPlayed > 0) {
      setAttendanceModalError(
        `${p.name} đã tham gia đánh ${p.matchesPlayed} trận, vui lòng chọn "Về sớm" thay vì "Chưa tới".`
      );
      return;
    }
    if (targetChoice === 'LEFT' && p.status === 'ABSENT') {
      setAttendanceModalError(
        `${p.name} chưa điểm danh có mặt tại sân nên chưa thể chọn "Về sớm".`
      );
      return;
    }
    setAttendanceModalError(null);
    setDraftAttendance((prev) => ({ ...prev, [p.playerId]: targetChoice }));
  }

  async function handleSaveAttendance() {
    if (!detail) return;
    setAttendanceModalError(null);
    setError(null);
    setBusy(true);
    try {
      const updates = detail.participants.map((p) => ({
        playerId: p.playerId,
        status: draftAttendance[p.playerId] ?? normalizeAttendanceChoice(p.status),
      }));
      const shouldRegenerate = detail.session.status === 'LIVE';
      const updated = await api.updateAttendance(detail.session.id, updates, shouldRegenerate);
      applyDetail(updated);
      setShowAttendanceModal(false);
    } catch (err) {
      setAttendanceModalError(
        err instanceof Error ? err.message : 'Không thể cập nhật danh sách có mặt.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmCancelMatch() {
    if (!detail || !cancelModal || cancelModal.countMatch === null) return;
    const targetMatchId = cancelModal.match.id;
    const countIt = cancelModal.countMatch;
    setError(null);
    setBusy(true);
    try {
      const updated = await api.cancelMatch(detail.session.id, targetMatchId, countIt);
      setUndoStack((prev) => prev.filter((a) => a.matchId !== targetMatchId));
      applyDetail(updated);
      setCancelModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể hủy cặp đấu.');
      setCancelModal(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyLink() {
    if (!detail) return;
    const publicUrl = `${window.location.origin}/s/${detail.session.publicCode}`;
    await navigator.clipboard.writeText(publicUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleCompleteMatch(match: MatchView, withScore: boolean) {
    if (!detail) return;
    setError(null);
    setBusy(true);
    try {
      const updated = withScore
        ? await api.completeMatch(
            detail.session.id,
            match.id,
            parseInt(scoreA, 10) || 0,
            parseInt(scoreB, 10) || 0
          )
        : await api.completeMatch(detail.session.id, match.id);
      setUndoStack((prev) => [...prev.slice(-9), { kind: 'COMPLETE_MATCH', matchId: match.id }]);
      applyDetail(updated);
      setScoreModalMatch(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể hoàn thành trận.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateScoreOnly(match: MatchView) {
    if (!detail) return;
    setError(null);
    const sA = parseInt(scoreA, 10) || 0;
    const sB = parseInt(scoreB, 10) || 0;
    setBusy(true);
    try {
      const updated = await api.updateScore(detail.session.id, match.id, sA, sB);
      applyDetail(updated);
      setScoreModalMatch(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật tỷ số.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUndo() {
    if (!detail || undoStack.length === 0) return;
    setError(null);
    const last = undoStack[undoStack.length - 1];
    setBusy(true);
    try {
      const updated = await api.undoMatch(detail.session.id, last.matchId);
      setUndoStack((prev) => prev.slice(0, -1));
      applyDetail(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể hoàn tác thao tác vừa rồi.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegenerate() {
    if (!detail) return;
    setError(null);
    setBusy(true);
    try {
      applyDetail(await api.generateMatches(detail.session.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xếp lịch.');
    } finally {
      setBusy(false);
    }
  }

  async function handleEndSession() {
    if (!detail) return;
    setError(null);
    setBusy(true);
    try {
      const updated = await api.endSession(detail.session.id);
      applyDetail(updated);
      setShowEndConfirm(false);
      setShowCostCalc(true);
      setTab('stats');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể kết thúc buổi.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResetSession() {
    if (!detail) return;
    if (!confirm('Reset toàn bộ trận đấu và số trận của buổi giao lưu này về 0?')) return;
    setError(null);
    setBusy(true);
    try {
      setUndoStack([]);
      applyDetail(await api.resetSession(detail.session.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể reset buổi chơi.');
    } finally {
      setBusy(false);
    }
  }

  function togglePaidLocal(playerId: number) {
    setPaidIds((prev) => {
      const next = new Set(prev);
      if (next.has(playerId)) next.delete(playerId);
      else next.add(playerId);
      return next;
    });
  }

  // Cost splitter: sanitizes VND inputs up to 9,999,999 đ and rounds up to nearest 1,000 đ
  const MAX_FEE = 9_999_999;
  function sanitizeFeeInput(raw: string): string {
    const digits = raw.replace(/\D/g, '');
    if (!digits) return '';
    return String(Math.min(MAX_FEE, parseInt(digits, 10)));
  }

  const activeHeadcount = Math.max(1, splitCount ?? detail.participants.length);
  const parsedCourtFee = Math.min(MAX_FEE, Math.max(0, parseInt(courtFee, 10) || 0));
  const parsedBallFee = Math.min(MAX_FEE, Math.max(0, parseInt(ballFee, 10) || 0));
  const totalFee = parsedCourtFee + parsedBallFee;
  const perPersonCost = totalFee > 0 ? Math.ceil(totalFee / activeHeadcount / 1000) * 1000 : 0;

  const costSplitterCard = isAdmin ? (
    <div className="ps-card p-4 space-y-3.5">
      <button
        type="button"
        onClick={() => setShowCostCalc(!showCostCalc)}
        className="w-full flex items-center justify-between text-left"
      >
        <span className="text-sm font-semibold flex items-center gap-1.5">
          <Calculator className="w-4 h-4 text-accent" />
          <span>Chia đều tiền sân + bóng</span>
        </span>
        <span className="text-xs text-accent font-medium">
          {showCostCalc ? 'Thu gọn' : 'Mở tính nhanh'}
        </span>
      </button>

      {showCostCalc && (
        <div className="animate-stage-in space-y-3.5 pt-3 border-t border-subtle">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">
                Tiền thuê sân (VNĐ)
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_FEE}
                step="10000"
                value={courtFee}
                onChange={(e) => setCourtFee(sanitizeFeeInput(e.target.value))}
                placeholder="VD: 600000"
                className="ps-input w-full tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">
                Tiền bóng & nước (VNĐ)
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_FEE}
                step="10000"
                value={ballFee}
                onChange={(e) => setBallFee(sanitizeFeeInput(e.target.value))}
                placeholder="0 nếu không có"
                className="ps-input w-full tabular-nums"
              />
            </div>
          </div>

          <div className="flex items-center justify-between p-3 rounded-xl ps-subtle">
            <div>
              <p className="text-xs font-medium">Số người chia tiền</p>
              <p className="text-[11px] text-secondary">Mặc định theo danh sách buổi</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSplitCount(Math.max(1, activeHeadcount - 1))}
                aria-label="Giảm số người chia"
                className="w-10 h-10 rounded-xl border border-subtle bg-card hover:bg-elevated flex items-center justify-center active:scale-95 transition"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="w-8 text-center text-base font-semibold tabular-nums">
                {activeHeadcount}
              </span>
              <button
                type="button"
                onClick={() => setSplitCount(activeHeadcount + 1)}
                aria-label="Tăng số người chia"
                className="w-10 h-10 rounded-xl border border-subtle bg-card hover:bg-elevated flex items-center justify-center active:scale-95 transition"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="px-3.5 py-2.5 rounded-xl ps-subtle flex items-center justify-between gap-2">
            <span className="text-xs text-secondary">Mỗi người đóng</span>
            <span className="text-sm font-semibold text-primary tabular-nums">
              {perPersonCost.toLocaleString('vi-VN')} đ / người
            </span>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-secondary">Đánh dấu đã chuyển khoản</span>
              <span className="font-medium tabular-nums text-accent">
                {paidIds.size}/{detail.participants.length} người
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {detail.participants.map((p) => {
                const isPaid = paidIds.has(p.playerId);
                return (
                  <button
                    key={p.playerId}
                    type="button"
                    onClick={() => togglePaidLocal(p.playerId)}
                    className={`min-h-[40px] px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border active:scale-95 transition ${
                      isPaid
                        ? 'bg-status-available-bg border-status-available/30 text-status-available'
                        : 'bg-card border-subtle text-secondary hover:text-primary'
                    }`}
                  >
                    {isPaid && <CheckCircle className="w-3.5 h-3.5 shrink-0" />}
                    <span>{p.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  ) : null;

  const courtBorder = playing
    ? 'border-l-[3px] border-l-status-available'
    : isEnded
    ? 'border-l-[3px] border-l-status-danger'
    : 'border-l-[3px] border-l-status-full';

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="ps-card p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-xs font-medium text-accent uppercase tracking-wider truncate">
                {detail.clubName}
              </p>
              {isEnded ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-status-danger-bg text-status-danger text-[10px] font-medium shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-status-danger" />
                  Đã kết thúc
                </span>
              ) : isDraft ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-status-full-bg text-status-full text-[10px] font-medium shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-status-full" />
                  Chưa bắt đầu
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-status-available-bg text-status-available text-[10px] font-medium shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-status-available animate-live-dot" />
                  Đang diễn ra
                </span>
              )}
            </div>
            <h2 className="text-lg font-semibold leading-snug mt-0.5">{detail.session.title}</h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onRatingModeChange(ratingMode === 'REC' ? 'DUPR' : 'REC')}
              className="flex-1 sm:flex-none min-h-[40px] px-3 rounded-xl border border-subtle text-xs font-medium bg-elevated active:scale-95 transition"
            >
              {ratingMode === 'REC' ? 'Trình: Phong trào' : 'Trình: DUPR'}
            </button>
            <button
              type="button"
              onClick={handleCopyLink}
              className="flex-1 sm:flex-none min-h-[40px] px-3.5 rounded-xl bg-accent-soft border border-accent-border text-accent text-xs font-medium flex items-center justify-center gap-1.5 active:scale-95 transition"
            >
              {copied ? (
                <Copy className="w-3.5 h-3.5" />
              ) : (
                <ShareAndroid className="w-3.5 h-3.5" />
              )}
              <span>{copied ? 'Đã chép link' : 'Link xem'}</span>
            </button>
          </div>
        </div>

        {/* Compact single-row session metadata */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-1 text-xs text-secondary tabular-nums">
          <span className="font-medium text-primary">{formatSessionDateTime(scheduledIso)}</span>
          <span className="text-muted">·</span>
          <span>
            {presentCount}/{detail.participants.length} có mặt
          </span>
          <span className="text-muted">·</span>
          <span>{court.name}</span>
          <span className="text-muted">·</span>
          <span>Chạm {targetScore}</span>
        </div>

        {/* Admin Quick Action Toolbar */}
        {isAdmin && (
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 pt-2 border-t border-subtle">
            {!isEnded && (
              <button
                type="button"
                disabled={busy}
                onClick={openAttendanceModal}
                className="col-span-2 sm:col-span-1 min-h-[42px] px-3.5 rounded-xl bg-accent-soft border border-accent-border text-accent text-xs font-semibold flex items-center justify-center gap-1.5 hover:opacity-90 active:scale-[0.98] transition"
              >
                <Community className="w-4 h-4" />
                <span>
                  Người có mặt ({presentCount}/{detail.participants.length})
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={!canUndo || busy}
              onClick={handleUndo}
              className="min-h-[42px] px-3 rounded-xl border border-subtle text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-40 hover:bg-elevated active:scale-95 transition"
            >
              <Undo className="w-3.5 h-3.5" />
              <span>Hoàn tác</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={handleResetSession}
              className="min-h-[42px] px-3 rounded-xl border border-subtle text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-elevated active:scale-95 transition"
            >
              <Restart className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>

            {!isEnded && !isDraft && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowEndConfirm(true)}
                className="col-span-2 sm:col-span-1 sm:ml-auto min-h-[42px] px-3.5 rounded-xl bg-status-playing-bg border border-status-playing/30 text-status-playing text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition"
              >
                <TriangleFlag className="w-3.5 h-3.5" />
                <span>Kết thúc sân</span>
              </button>
            )}
          </div>
        )}

        {/* Sub-tabs */}
        <div className={`grid gap-1 p-1 rounded-xl bg-elevated ${isEnded ? 'grid-cols-2' : 'grid-cols-3'}`}>
          {(isEnded
            ? ([
                { key: 'stats', label: 'Tổng kết buổi' },
                { key: 'matches', label: `Lịch (${detail.matches.length})` },
              ] as const)
            : ([
                { key: 'courts', label: 'Sân đánh' },
                { key: 'matches', label: `Lịch (${detail.matches.length})` },
                { key: 'stats', label: 'Thống kê' },
              ] as const)
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`min-h-[42px] px-1.5 rounded-lg text-xs sm:text-sm font-medium transition tabular-nums ${
                tab === t.key ? 'bg-card text-primary border border-subtle font-semibold' : 'text-secondary'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-status-danger-bg border border-status-danger/30 text-xs text-status-danger font-medium">
          {error}
        </div>
      )}

      {/* TAB 1: LIVE COURT */}
      {!isEnded && tab === 'courts' && (
        <div className="space-y-3">
          {isDraft ? (
            <div className="ps-card p-5 text-center space-y-3 border-l-[3px] border-l-status-full">
              <span className="inline-block px-2.5 py-1 rounded-full bg-status-full-bg text-status-full text-[11px] font-medium tabular-nums">
                Chưa bắt đầu{startComp ? ` · ${startComp.label}` : ''}
              </span>
              <p className="text-sm font-semibold">Điểm danh trước khi xếp sân</p>
              <p className="text-xs text-secondary tabular-nums">
                Đã có mặt{' '}
                <span className="font-semibold text-primary">
                  {presentCount}/{detail.participants.length}
                </span>{' '}
                người
                {presentCount < 4 ? ' · Cần tối thiểu 4 người' : ' · Sẵn sàng bắt đầu'}
              </p>
              {isAdmin && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-w-md mx-auto pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={openAttendanceModal}
                    className="ps-btn-secondary min-h-[48px] flex items-center justify-center gap-1.5"
                  >
                    <Community className="w-4 h-4 text-accent" />
                    <span>
                      Người có mặt ({presentCount}/{detail.participants.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={busy || presentCount < 4}
                    onClick={handleRegenerate}
                    className="ps-btn-primary min-h-[48px] disabled:opacity-40"
                  >
                    Xếp lịch thi đấu
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className={`ps-card p-4 space-y-3 ${courtBorder}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        playing ? 'bg-status-available animate-live-dot' : 'bg-status-full'
                      }`}
                    />
                    <span className="text-base font-semibold">{court.name}</span>
                    {playing && (
                      <span className="px-2 py-0.5 rounded-md bg-elevated text-[11px] font-medium tabular-nums text-secondary">
                        Trận {matchNumberById.get(playing.id) ?? playing.roundOrder}
                      </span>
                    )}
                    {elapsed && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-elevated text-[11px] font-medium tabular-nums text-secondary">
                        <Clock className="w-3 h-3" />
                        {elapsed}
                      </span>
                    )}
                  </div>

                  {playing ? (
                    isAdmin && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setCancelModal({ match: playing, countMatch: null })}
                        title="Hủy cặp đấu này"
                        aria-label={`Hủy cặp đấu trên ${court.name}`}
                        className="w-9 h-9 rounded-xl border border-subtle bg-elevated hover:bg-status-danger-bg hover:text-status-danger hover:border-status-danger/30 text-secondary flex items-center justify-center active:scale-95 transition"
                      >
                        <Xmark className="w-4 h-4" />
                      </button>
                    )
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-md bg-status-full-bg text-status-full text-[11px] font-medium">
                      Sân trống
                    </span>
                  )}
                </div>

                {playing ? (
                  <>
                    <div className="grid grid-cols-[1fr,auto,1fr] items-center gap-2 ps-subtle rounded-xl p-2.5 sm:p-3">
                      <div className="space-y-1.5 min-w-0">
                        {[playing.teamAP1, playing.teamAP2].map((slot) => {
                          const pMeta = participantById.get(slot.id);
                          return (
                            <div
                              key={slot.id}
                              className="w-full min-h-[44px] text-left rounded-xl px-2.5 py-1.5 flex flex-col justify-center bg-card border border-subtle/80"
                            >
                              <span className="text-sm sm:text-[15px] font-medium leading-tight">
                                <PlayerNameWithBadges
                                  name={slot.name}
                                  late={pMeta?.late}
                                  leftEarly={pMeta?.leftEarly}
                                />
                              </span>
                              <span className="text-[11px] text-secondary tabular-nums mt-0.5">
                                {formatRating(slot.recRating, slot.duprRating, ratingMode)}
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      <div className="px-1 sm:px-2 text-xs font-semibold text-muted">VS</div>

                      <div className="space-y-1.5 min-w-0">
                        {[playing.teamBP1, playing.teamBP2].map((slot) => {
                          const pMeta = participantById.get(slot.id);
                          return (
                            <div
                              key={slot.id}
                              className="w-full min-h-[44px] text-right rounded-xl px-2.5 py-1.5 flex flex-col items-end justify-center bg-card border border-subtle/80"
                            >
                              <span className="text-sm sm:text-[15px] font-medium leading-tight">
                                <PlayerNameWithBadges
                                  name={slot.name}
                                  late={pMeta?.late}
                                  leftEarly={pMeta?.leftEarly}
                                />
                              </span>
                              <span className="text-[11px] text-secondary tabular-nums mt-0.5">
                                {formatRating(slot.recRating, slot.duprRating, ratingMode)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {isAdmin && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleCompleteMatch(playing, false)}
                          className="flex-[1.35] min-h-[48px] ps-btn-primary text-sm flex items-center justify-center gap-1.5"
                        >
                          <CheckCircle className="w-4 h-4 shrink-0" />
                          <span>Tick xong trận</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setScoreA(defaultWinScore);
                            setScoreB(defaultLoseScore);
                            setScoreModalMatch(playing);
                          }}
                          className="flex-1 sm:flex-none min-h-[48px] ps-btn-secondary text-sm"
                        >
                          Nhập tỷ số
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="py-2 space-y-2">
                    <p className="text-xs text-secondary">
                      {presentCount < 4
                        ? `Hiện mới có ${presentCount} người có mặt — cần ít nhất 4 người để tiếp tục xếp cặp.`
                        : 'Sân đang trống. Bấm tính lại lịch để xếp lượt mới.'}
                    </p>
                    {isAdmin && presentCount >= 4 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleRegenerate}
                        className="ps-btn-secondary !min-h-[40px] text-xs inline-flex items-center gap-1.5"
                      >
                        <Refresh className="w-3.5 h-3.5" />
                        <span>Xếp lượt tiếp theo</span>
                      </button>
                    )}
                  </div>
                )}

                {nextUp && (
                  <div className="pt-2.5 border-t border-subtle flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs text-secondary">
                    <span className="flex items-center gap-1.5 font-medium shrink-0 text-status-queue">
                      <span className="w-1.5 h-1.5 rounded-full bg-status-queue" />
                      Sắp tới lượt:
                    </span>
                    <span className="sm:text-right leading-relaxed text-primary/90">
                      {nextUp.teamAP1.name} + {nextUp.teamAP2.name}{' '}
                      <span className="text-muted">vs</span> {nextUp.teamBP1.name} +{' '}
                      {nextUp.teamBP2.name}
                    </span>
                  </div>
                )}
              </div>

              {isAdmin && presentCount >= 4 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleRegenerate}
                    className="ps-btn-secondary !min-h-[38px] text-xs inline-flex items-center gap-1.5"
                  >
                    <Refresh className="w-3.5 h-3.5" />
                    <span>Tính lại hàng chờ</span>
                  </button>
                </div>
              )}
            </>
          )}

          {costSplitterCard}
        </div>
      )}

      {/* TAB 2: SCHEDULE & SCORES */}
      {tab === 'matches' && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-elevated border border-subtle">
            {(
              [
                {
                  key: 'QUEUED',
                  label: 'Đang Chờ',
                  count: queuedMatches.length,
                  dot: 'bg-status-full',
                },
                {
                  key: 'PLAYING',
                  label: 'Đang Đánh',
                  count: playingMatchesList.length,
                  dot: 'bg-status-available animate-live-dot',
                },
                {
                  key: 'COMPLETED',
                  label: 'Đã Đánh',
                  count: completedMatchesList.length,
                  dot: 'bg-status-danger',
                },
              ] as const
            ).map((opt) => {
              const active = matchFilter === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setMatchFilter(opt.key)}
                  className={`min-h-[44px] px-1.5 sm:px-2 py-1 rounded-lg text-[11px] sm:text-xs font-medium flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition tabular-nums ${
                    active
                      ? 'bg-card text-primary border border-subtle font-semibold'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  <span className="inline-flex items-center gap-1">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${opt.dot}`} />
                    <span>{opt.label}</span>
                  </span>
                  <span className="text-[10px] sm:text-[11px] opacity-75">({opt.count})</span>
                </button>
              );
            })}
          </div>

          {/* OPTION 1: ĐANG CHỜ */}
          {matchFilter === 'QUEUED' && (
            <div className="space-y-2.5">
              {queuedMatches.length === 0 ? (
                <div className="ps-card p-6 text-center text-xs text-secondary">
                  Không có trận đang chờ
                </div>
              ) : (
                queuedMatches.map((m, idx) => {
                  const matchNum = matchNumberById.get(m.id) ?? m.roundOrder;
                  const isNext = idx === 0;
                  return (
                    <div
                      key={m.id}
                      className={`ps-card p-3.5 space-y-2 ${
                        isNext ? 'border-l-[3px] border-l-status-queue' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="px-2 py-0.5 rounded-md bg-elevated font-semibold text-primary tabular-nums shrink-0">
                            Trận {matchNum}
                          </span>
                          <span className="font-medium text-secondary truncate">
                            {m.courtName}
                          </span>
                          {isNext && (
                            <span className="px-1.5 py-0.5 rounded-md bg-status-queue-bg text-status-queue text-[10px] font-medium shrink-0">
                              Sắp vào
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-[1fr,auto,1fr] items-center gap-2 text-sm">
                        <div className="min-w-0 font-medium space-y-0.5 leading-snug">
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamAP1.name}
                              late={participantById.get(m.teamAP1.id)?.late}
                              leftEarly={participantById.get(m.teamAP1.id)?.leftEarly}
                            />
                          </div>
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamAP2.name}
                              late={participantById.get(m.teamAP2.id)?.late}
                              leftEarly={participantById.get(m.teamAP2.id)?.leftEarly}
                            />
                          </div>
                        </div>
                        <div className="px-2.5 py-1 rounded-lg bg-elevated font-medium tabular-nums text-xs shrink-0 text-secondary">
                          vs
                        </div>
                        <div className="min-w-0 text-right font-medium space-y-0.5 leading-snug">
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamBP1.name}
                              late={participantById.get(m.teamBP1.id)?.late}
                              leftEarly={participantById.get(m.teamBP1.id)?.leftEarly}
                            />
                          </div>
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamBP2.name}
                              late={participantById.get(m.teamBP2.id)?.late}
                              leftEarly={participantById.get(m.teamBP2.id)?.leftEarly}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* OPTION 2: ĐANG ĐÁNH */}
          {matchFilter === 'PLAYING' && (
            <div className="space-y-2.5">
              {playingMatchesList.length === 0 ? (
                <div className="ps-card p-6 text-center text-xs text-secondary">
                  Hiện chưa có trận nào đang đánh
                </div>
              ) : (
                playingMatchesList.map((m) => {
                  const matchNum = matchNumberById.get(m.id) ?? m.roundOrder;
                  const matchElapsed = formatElapsed(m.startedAt, nowMs);
                  return (
                    <div
                      key={m.id}
                      className="ps-card p-3.5 space-y-2.5 border-l-[3px] border-l-status-available"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span className="px-2 py-0.5 rounded-md bg-status-available-bg text-status-available font-semibold tabular-nums shrink-0">
                            Trận {matchNum}
                          </span>
                          <span className="font-semibold text-primary truncate">
                            {m.courtName}
                          </span>
                          {(m.startedAt || matchElapsed) && (
                            <span className="inline-flex items-center gap-1 text-secondary tabular-nums shrink-0">
                              <Clock className="w-3 h-3" />
                              {m.startedAt ? formatTimeHHMM(m.startedAt) : ''}
                              {matchElapsed ? ` · ${matchElapsed}` : ''}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-[1fr,auto,1fr] items-center gap-2 text-sm">
                        <div className="min-w-0 font-medium space-y-0.5 leading-snug">
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamAP1.name}
                              late={participantById.get(m.teamAP1.id)?.late}
                              leftEarly={participantById.get(m.teamAP1.id)?.leftEarly}
                            />
                          </div>
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamAP2.name}
                              late={participantById.get(m.teamAP2.id)?.late}
                              leftEarly={participantById.get(m.teamAP2.id)?.leftEarly}
                            />
                          </div>
                        </div>
                        <div className="px-2.5 py-1 rounded-lg bg-elevated font-medium tabular-nums text-xs shrink-0 text-secondary">
                          vs
                        </div>
                        <div className="min-w-0 text-right font-medium space-y-0.5 leading-snug">
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamBP1.name}
                              late={participantById.get(m.teamBP1.id)?.late}
                              leftEarly={participantById.get(m.teamBP1.id)?.leftEarly}
                            />
                          </div>
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamBP2.name}
                              late={participantById.get(m.teamBP2.id)?.late}
                              leftEarly={participantById.get(m.teamBP2.id)?.leftEarly}
                            />
                          </div>
                        </div>
                      </div>

                      {isAdmin && (
                        <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1 border-t border-subtle/60">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleCompleteMatch(m, false)}
                            className="min-h-[40px] px-3 rounded-xl border border-status-available/30 bg-status-available-bg text-xs font-semibold text-status-available flex items-center justify-center gap-1.5 active:scale-95 transition"
                          >
                            <CheckCircle className="w-4 h-4" />
                            <span>Xong trận</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setScoreA(defaultWinScore);
                              setScoreB(defaultLoseScore);
                              setScoreModalMatch(m);
                            }}
                            className="min-h-[40px] px-3 rounded-xl border border-accent-border bg-accent-soft text-xs font-semibold text-accent flex items-center justify-center gap-1.5 active:scale-95 transition"
                          >
                            <EditPencil className="w-4 h-4" />
                            <span>Nhập tỷ số</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* OPTION 3: ĐÃ ĐÁNH */}
          {matchFilter === 'COMPLETED' && (
            <div className="space-y-2.5">
              {completedMatchesList.length === 0 ? (
                <div className="ps-card p-6 text-center text-xs text-secondary">
                  Chưa có trận nào hoàn thành
                </div>
              ) : (
                completedMatchesList.map((m) => {
                  const matchNum = matchNumberById.get(m.id) ?? m.roundOrder;
                  const timeAndDur = formatCompletedTimeAndDuration(m.startedAt, m.completedAt);
                  const hasScore =
                    m.scoreStatus === 'UPDATED' && m.scoreA != null && m.scoreB != null;

                  return (
                    <div key={m.id} className="ps-card p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span className="px-2 py-0.5 rounded-md bg-elevated font-semibold text-primary tabular-nums shrink-0">
                            Trận {matchNum}
                          </span>
                          <span className="font-medium text-primary shrink-0">{m.courtName}</span>
                          {timeAndDur && (
                            <span className="inline-flex items-center gap-1 text-secondary tabular-nums">
                              <Clock className="w-3 h-3 shrink-0" />
                              <span>{timeAndDur}</span>
                            </span>
                          )}
                        </div>
                        {!hasScore && (
                          <span className="px-2 py-0.5 rounded-md bg-status-full-bg text-status-full text-[11px] font-medium shrink-0">
                            Chưa tỷ số
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-[1fr,auto,1fr] items-center gap-2 text-sm">
                        <div className="min-w-0 font-medium space-y-0.5 leading-snug">
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamAP1.name}
                              late={participantById.get(m.teamAP1.id)?.late}
                              leftEarly={participantById.get(m.teamAP1.id)?.leftEarly}
                            />
                          </div>
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamAP2.name}
                              late={participantById.get(m.teamAP2.id)?.late}
                              leftEarly={participantById.get(m.teamAP2.id)?.leftEarly}
                            />
                          </div>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-lg bg-elevated font-semibold tabular-nums text-xs sm:text-sm shrink-0">
                          {hasScore ? `${m.scoreA} - ${m.scoreB}` : 'vs'}
                        </div>
                        <div className="min-w-0 text-right font-medium space-y-0.5 leading-snug">
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamBP1.name}
                              late={participantById.get(m.teamBP1.id)?.late}
                              leftEarly={participantById.get(m.teamBP1.id)?.leftEarly}
                            />
                          </div>
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamBP2.name}
                              late={participantById.get(m.teamBP2.id)?.late}
                              leftEarly={participantById.get(m.teamBP2.id)?.leftEarly}
                            />
                          </div>
                        </div>
                      </div>

                      {isAdmin && (
                        <div className="grid grid-cols-2 gap-2 pt-1 border-t border-subtle/60 sm:flex sm:justify-end">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setError(null);
                              setBusy(true);
                              try {
                                applyDetail(await api.undoMatch(detail.session.id, m.id));
                              } catch (err) {
                                setError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Không thể đưa lại vào sân.'
                                );
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="min-h-[40px] px-3 rounded-xl border border-subtle bg-elevated text-xs font-medium text-secondary hover:text-primary flex items-center justify-center gap-1.5 active:scale-95 transition"
                          >
                            <Undo className="w-3.5 h-3.5" />
                            <span>Đưa lại sân</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setScoreA(m.scoreA != null ? String(m.scoreA) : defaultWinScore);
                              setScoreB(m.scoreB != null ? String(m.scoreB) : defaultLoseScore);
                              setScoreModalMatch(m);
                            }}
                            className="min-h-[40px] px-3 rounded-xl border border-accent-border bg-accent-soft text-xs font-semibold text-accent flex items-center justify-center gap-1.5 active:scale-95 transition"
                          >
                            <EditPencil className="w-3.5 h-3.5" />
                            <span>
                              {m.scoreStatus === 'PENDING' ? 'Cập nhật tỷ số' : 'Sửa tỷ số'}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SUMMARY & STATS */}
      {tab === 'stats' && (
        <div className="space-y-4">
          <div className="ps-card p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">
                {isEnded ? 'Tổng kết buổi' : 'Thống kê trực tiếp'}
              </h3>
              <p className="text-xs text-secondary">Xuất ảnh bảng xếp hạng & MVP</p>
            </div>
            <button
              type="button"
              onClick={() => downloadSessionSummaryPng(detail)}
              className="ps-btn-primary w-full sm:w-auto !min-h-[44px] text-xs flex items-center justify-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              <span>Tải ảnh tổng kết</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="ps-card p-3 text-center">
              <p className="text-xs text-secondary">Đã hoàn thành</p>
              <p className="text-lg font-semibold tabular-nums">
                {detail.stats.completedMatches}
              </p>
            </div>
            <div className="ps-card p-3 text-center">
              <p className="text-xs text-secondary">Có tỷ số</p>
              <p className="text-lg font-semibold tabular-nums text-status-available">
                {detail.stats.scoredMatches}
              </p>
            </div>
            <div className="ps-card p-3 text-center">
              <p className="text-xs text-secondary">Chưa cập nhật</p>
              <p className="text-lg font-semibold tabular-nums text-status-playing">
                {detail.stats.pendingScoreMatches}
              </p>
            </div>
          </div>

          <div className="ps-card overflow-hidden">
            {(() => {
              const lateCount = detail.stats.leaderboard.filter((r) => r.late).length;
              return (
                <div className="px-3.5 sm:px-4 py-3 border-b border-subtle flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">Bảng số trận & Thành tích</span>
                  {lateCount > 0 ? (
                    <span className="px-2 py-0.5 rounded-md bg-status-playing-bg border border-status-playing/30 text-status-playing text-[11px] font-semibold tabular-nums shrink-0">
                      {lateCount} đến muộn
                    </span>
                  ) : (
                    <span className="text-xs text-secondary">Cân bằng thời lượng</span>
                  )}
                </div>
              );
            })()}

            <div className="px-3 sm:px-4 py-2.5 bg-elevated/60 border-b border-subtle grid grid-cols-[minmax(0,1.55fr)_0.85fr_0.85fr_0.95fr] items-center gap-1.5 sm:gap-2 text-[11px] font-medium text-secondary">
              <span>Vợt thủ</span>
              <span className="text-center">Tỉ lệ thắng</span>
              <span className="text-center">Thắng</span>
              <span className="text-center">Số trận</span>
            </div>

            <div className="divide-y divide-subtle">
              {detail.stats.leaderboard.map((row) => {
                const pMeta = participantById.get(row.playerId);
                const isLate = Boolean(row.late || pMeta?.late);
                const isLeftEarly = Boolean(row.leftEarly || pMeta?.leftEarly);
                const arrival = isLate
                  ? describeArrivalOffset(scheduledIso, pMeta?.checkedInAt)
                  : null;
                const lateLabel =
                  arrival && arrival.kind === 'LATE'
                    ? `Đến ${arrival.label.toLowerCase()}`
                    : 'Đến muộn';
                const offset = pMeta?.fairnessOffset ?? 0;
                const matchLabel =
                  offset > 0
                    ? `${row.matchesPlayed}/${row.matchesPlayed + offset} trận`
                    : `${row.matchesPlayed} trận`;

                return (
                  <div
                    key={row.playerId}
                    className="px-3 sm:px-4 py-3 grid grid-cols-[minmax(0,1.55fr)_0.85fr_0.85fr_0.95fr] items-center gap-1.5 sm:gap-2"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-medium text-sm truncate">{row.name}</span>
                        {row.mvp && (
                          <span className="px-1.5 py-0.5 rounded-md bg-status-playing-bg text-status-playing text-[10px] font-semibold shrink-0">
                            MVP
                          </span>
                        )}
                      </div>

                      {(isLate || isLeftEarly) && (
                        <div className="flex items-center gap-1 flex-wrap">
                          {isLate && (
                            <span className="px-1.5 py-0.5 rounded-md bg-status-playing-bg border border-status-playing/35 text-status-playing text-[10px] font-semibold leading-none tabular-nums">
                              {lateLabel}
                            </span>
                          )}
                          {isLeftEarly && (
                            <span className="px-1.5 py-0.5 rounded-md bg-status-full-bg border border-subtle text-status-full text-[10px] font-medium leading-none">
                              Về sớm
                            </span>
                          )}
                        </div>
                      )}

                      {row.scoredMatches > 0 && (
                        <p className="text-[11px] text-secondary tabular-nums">
                          Hiệu số{' '}
                          <span
                            className={
                              row.pointDiff > 0
                                ? 'text-status-available'
                                : row.pointDiff < 0
                                ? 'text-status-danger'
                                : 'text-secondary'
                            }
                          >
                            {row.pointDiff >= 0 ? '+' : ''}
                            {row.pointDiff}
                          </span>
                        </p>
                      )}
                    </div>

                    <span
                      className={`text-center text-sm font-medium tabular-nums ${
                        row.scoredMatches === 0
                          ? 'text-muted'
                          : row.winRate >= 50
                          ? 'text-status-available'
                          : 'text-secondary'
                      }`}
                    >
                      {row.scoredMatches > 0 ? `${Math.round(row.winRate)}%` : '—'}
                    </span>

                    <span className="text-center text-sm font-medium tabular-nums text-primary">
                      {row.matchesPlayed > 0 ? `${row.wins}/${row.matchesPlayed}` : '—'}
                    </span>

                    <div className="flex justify-center">
                      <span
                        title={
                          offset > 0
                            ? `Đã đánh ${row.matchesPlayed} trận (nếu đến đúng giờ là ${row.matchesPlayed + offset} trận)`
                            : undefined
                        }
                        className="px-2.5 py-1 rounded-lg bg-elevated text-xs font-medium tabular-nums text-center whitespace-nowrap"
                      >
                        {matchLabel}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {costSplitterCard}
        </div>
      )}

      {/* Attendance / Check-in & Early-Leave Modal */}
      {showAttendanceModal &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
            <div className="animate-modal-pop w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-card p-4 sm:p-5 modal-safe-bottom sm:pb-5 border-t sm:border border-subtle space-y-3 max-h-[92vh] sm:max-h-[88vh] flex flex-col">
              <div className="w-10 h-1 rounded-full bg-border-strong mx-auto -mt-1 sm:hidden shrink-0" />
              <div className="flex items-start justify-between gap-2 shrink-0">
                <div>
                  <h3 className="text-base font-semibold">Người có mặt</h3>
                  <p className="text-xs text-secondary mt-0.5 tabular-nums">
                    Lịch{' '}
                    <span className="font-medium text-primary">
                      {formatSessionDateTime(scheduledIso)}
                    </span>{' '}
                    · Hiện tại <span className="font-medium text-primary">{vnNow.timeLabel}</span>{' '}
                    · Muộn &gt; 15p
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAttendanceModal(false)}
                  aria-label="Đóng"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-secondary hover:bg-elevated shrink-0"
                >
                  <Xmark className="w-5 h-5" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl ps-subtle text-xs shrink-0">
                <span className="text-secondary">
                  Có mặt:{' '}
                  <strong className="font-semibold text-primary tabular-nums">
                    {
                      detail.participants.filter(
                        (p) =>
                          (draftAttendance[p.playerId] ?? normalizeAttendanceChoice(p.status)) ===
                          'READY'
                      ).length
                    }
                    /{detail.participants.length}
                  </strong>{' '}
                  người
                </span>
                <button
                  type="button"
                  onClick={handleMarkAllPresent}
                  className="min-h-[36px] px-3 rounded-xl bg-accent-soft border border-accent-border text-accent font-semibold flex items-center gap-1 active:scale-95 transition"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Có mặt tất cả</span>
                </button>
              </div>

              {attendanceModalError && (
                <div className="p-2.5 rounded-xl bg-status-danger-bg border border-status-danger/30 text-xs text-status-danger font-medium shrink-0">
                  {attendanceModalError}
                </div>
              )}

              <div className="overflow-y-auto flex-1 divide-y divide-subtle pr-1 -mr-1">
                {detail.participants.map((p) => {
                  const choice =
                    draftAttendance[p.playerId] ?? normalizeAttendanceChoice(p.status);
                  const onCourt = playingPlayerIds.has(p.playerId);
                  const canChooseLeft = p.status !== 'ABSENT';
                  const arrival = describeArrivalOffset(scheduledIso, p.checkedInAt);

                  return (
                    <div
                      key={p.playerId}
                      className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <PlayerNameWithBadges
                            name={p.name}
                            late={p.late}
                            leftEarly={choice === 'LEFT'}
                            className="text-sm font-medium"
                          />
                          <span className="text-xs text-secondary tabular-nums shrink-0">
                            ({formatRating(p.recRating, p.duprRating, ratingMode)})
                          </span>
                        </div>
                        <p className="text-[11px] text-secondary tabular-nums mt-0.5">
                          {onCourt ? (
                            <span className="text-status-playing font-medium">
                              Đang đánh · {court.name}
                            </span>
                          ) : choice === 'LEFT' ? (
                            p.checkedOutAt ? (
                              `Về ${formatTimeHHMM(p.checkedOutAt)}${p.matchesPlayed > 0 ? ` · ${p.matchesPlayed} trận` : ''}`
                            ) : (
                              'Sẽ đánh dấu về sớm'
                            )
                          ) : choice === 'READY' ? (
                            p.checkedInAt ? (
                              <>
                                <span>{formatTimeHHMM(p.checkedInAt)}</span>
                                {arrival && (
                                  <span
                                    className={
                                      arrival.kind === 'LATE'
                                        ? ' text-accent font-medium'
                                        : ' text-status-available font-medium'
                                    }
                                  >
                                    {' '}
                                    · {arrival.label}
                                  </span>
                                )}
                                {p.matchesPlayed > 0 && <span> · {p.matchesPlayed} trận</span>}
                              </>
                            ) : (
                              'Sẽ điểm danh khi lưu'
                            )
                          ) : (
                            'Chưa tới'
                          )}
                        </p>
                      </div>

                      <div className="grid grid-cols-3 sm:inline-flex w-full sm:w-auto rounded-xl bg-elevated p-0.5 border border-subtle text-xs shrink-0">
                        <button
                          type="button"
                          onClick={() => handleSelectAttendanceChoice(p, 'ABSENT')}
                          className={`min-h-[38px] sm:min-h-[32px] px-2.5 rounded-lg transition ${
                            choice === 'ABSENT'
                              ? 'bg-card text-primary font-semibold border border-subtle'
                              : 'text-secondary hover:text-primary'
                          } ${onCourt || p.matchesPlayed > 0 ? 'opacity-45' : ''}`}
                        >
                          Chưa tới
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectAttendanceChoice(p, 'READY')}
                          className={`min-h-[38px] sm:min-h-[32px] px-2.5 rounded-lg transition ${
                            choice === 'READY'
                              ? 'bg-status-available-bg text-status-available font-semibold border border-status-available/30'
                              : 'text-secondary hover:text-primary'
                          }`}
                        >
                          Có mặt
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectAttendanceChoice(p, 'LEFT')}
                          className={`min-h-[38px] sm:min-h-[32px] px-2.5 rounded-lg transition ${
                            choice === 'LEFT'
                              ? 'bg-status-full-bg text-status-full font-semibold border border-subtle'
                              : 'text-secondary hover:text-primary'
                          } ${!canChooseLeft || onCourt ? 'opacity-45' : ''}`}
                        >
                          Về sớm
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex gap-2 pt-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowAttendanceModal(false)}
                  className="ps-btn-secondary min-h-[48px] flex-1"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveAttendance}
                  className="ps-btn-primary min-h-[48px] flex-[1.5]"
                >
                  {busy
                    ? 'Đang lưu...'
                    : detail.session.status === 'LIVE'
                    ? 'Lưu & Cập nhật lịch'
                    : 'Lưu điểm danh'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* 2-Step Cancel Match Modal ("Lưu hay Không lưu?" -> "Chắc chưa?") */}
      {cancelModal &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
            <div className="animate-modal-pop w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-card p-5 modal-safe-bottom sm:pb-5 border-t sm:border border-subtle space-y-3.5">
              <div className="w-10 h-1 rounded-full bg-border-strong mx-auto -mt-1 sm:hidden" />
              {cancelModal.countMatch === null ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold">
                        Hủy trận · {cancelModal.match.courtName}
                      </h3>
                      {formatElapsed(cancelModal.match.startedAt, nowMs) && (
                        <p className="text-xs text-secondary tabular-nums mt-0.5">
                          Đã đánh: {formatElapsed(cancelModal.match.startedAt, nowMs)}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setCancelModal(null)}
                      className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-secondary hover:bg-elevated"
                    >
                      <Xmark className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-3 rounded-xl ps-subtle text-xs font-medium text-center">
                    {cancelModal.match.teamAP1.name} + {cancelModal.match.teamAP2.name}{' '}
                    <span className="text-muted mx-1">vs</span> {cancelModal.match.teamBP1.name} +{' '}
                    {cancelModal.match.teamBP2.name}
                  </div>

                  <p className="text-xs text-secondary">Chọn cách xử lý lượt đấu này:</p>

                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setCancelModal({ match: cancelModal.match, countMatch: true })}
                      className="w-full p-3 rounded-xl border border-accent-border bg-accent-soft text-left hover:opacity-90 transition"
                    >
                      <p className="text-xs font-semibold text-accent">Lưu (+1 trận)</p>
                      <p className="text-[11px] text-secondary mt-0.5">
                        Tính 1 trận cho 4 người, không ghi tỷ số
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setCancelModal({ match: cancelModal.match, countMatch: false })
                      }
                      className="w-full p-3 rounded-xl border border-subtle bg-elevated text-left hover:border-status-danger/40 transition"
                    >
                      <p className="text-xs font-semibold text-primary">Không lưu (Vứt bỏ)</p>
                      <p className="text-[11px] text-secondary mt-0.5">
                        Coi như chưa đánh, không cộng số trận
                      </p>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setCancelModal(null)}
                    className="w-full ps-btn-secondary mt-1"
                  >
                    Đóng
                  </button>
                </>
              ) : (
                <>
                  <h3 className="text-base font-semibold text-primary">Xác nhận hủy trận?</h3>

                  <div className="p-3 rounded-xl ps-subtle space-y-1 text-xs">
                    <p className="font-medium text-primary">
                      {cancelModal.match.courtName}: {cancelModal.match.teamAP1.name} +{' '}
                      {cancelModal.match.teamAP2.name} vs {cancelModal.match.teamBP1.name} +{' '}
                      {cancelModal.match.teamBP2.name}
                    </p>
                    <p
                      className={
                        cancelModal.countMatch
                          ? 'text-accent font-semibold'
                          : 'text-status-danger font-semibold'
                      }
                    >
                      {cancelModal.countMatch
                        ? 'Lưu (+1 trận cho 4 người)'
                        : 'Không lưu (vứt bỏ, không cộng trận)'}
                    </p>
                  </div>

                  <p className="text-xs text-secondary">
                    Trận sẽ xóa hẳn (không hoàn tác) và chuyển ngay sang cặp tiếp theo.
                  </p>

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setCancelModal({ match: cancelModal.match, countMatch: null })}
                      className="flex-1 ps-btn-secondary"
                    >
                      Quay lại
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleConfirmCancelMatch}
                      className="flex-1 min-h-[42px] px-4 rounded-xl bg-status-danger-bg border border-status-danger/40 text-status-danger text-xs font-semibold hover:opacity-90 transition disabled:opacity-40"
                    >
                      {busy ? 'Đang hủy...' : 'Chắc chắn hủy'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* End Session Confirmation Modal */}
      {showEndConfirm &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
            <div className="animate-modal-pop w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-card p-5 modal-safe-bottom sm:pb-5 border-t sm:border border-subtle space-y-3.5">
              <div className="w-10 h-1 rounded-full bg-border-strong mx-auto -mt-1 sm:hidden" />
              <div className="flex items-center gap-2 text-status-playing">
                <TriangleFlag className="w-5 h-5 shrink-0" />
                <h3 className="text-base font-semibold text-primary">Kết thúc buổi chơi?</h3>
              </div>
              <p className="text-xs text-secondary leading-relaxed">
                Đã hoàn thành{' '}
                <span className="tabular-nums font-medium text-primary">
                  {detail.stats.completedMatches}
                </span>{' '}
                trận{playing ? ' (còn 1 trận đang đánh)' : ''}. Đóng hàng chờ để chốt MVP và chia tiền.
              </p>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowEndConfirm(false)}
                  className="flex-1 min-h-[48px] ps-btn-secondary"
                >
                  Chưa, đánh tiếp
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleEndSession}
                  className="flex-1 min-h-[48px] ps-btn-primary"
                >
                  {busy ? 'Đang chốt...' : 'Kết thúc sân'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Score Modal */}
      {scoreModalMatch &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
            <div className="animate-modal-pop w-full sm:max-w-sm bg-card rounded-t-3xl sm:rounded-2xl p-5 modal-safe-bottom sm:pb-5 border-t sm:border border-subtle space-y-4">
              <div className="w-10 h-1 rounded-full bg-border-strong mx-auto -mt-1 sm:hidden" />
              <h3 className="text-base font-semibold">
                {scoreModalMatch.status === 'PLAYING' ? 'Hoàn thành & Nhập tỷ số' : 'Cập nhật tỷ số'}
              </h3>
              <div className="grid grid-cols-[1fr,auto,1fr] items-center gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-secondary mb-1.5 truncate">
                    {scoreModalMatch.teamAP1.name} + {scoreModalMatch.teamAP2.name}
                  </p>
                  <input
                    type="number"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    min={0}
                    max={99}
                    value={scoreA}
                    onChange={(e) => setScoreA(e.target.value)}
                    className="ps-input w-full !min-h-[56px] text-center !text-2xl font-semibold tabular-nums"
                  />
                </div>
                <span className="text-muted font-semibold text-lg pt-5">-</span>
                <div className="min-w-0">
                  <p className="text-xs text-secondary mb-1.5 truncate text-right">
                    {scoreModalMatch.teamBP1.name} + {scoreModalMatch.teamBP2.name}
                  </p>
                  <input
                    type="number"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    min={0}
                    max={99}
                    value={scoreB}
                    onChange={(e) => setScoreB(e.target.value)}
                    className="ps-input w-full !min-h-[56px] text-center !text-2xl font-semibold tabular-nums"
                  />
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setScoreModalMatch(null)}
                  className="flex-1 min-h-[48px] ps-btn-secondary"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    scoreModalMatch.status === 'PLAYING'
                      ? handleCompleteMatch(scoreModalMatch, true)
                      : handleUpdateScoreOnly(scoreModalMatch)
                  }
                  className="flex-1 min-h-[48px] ps-btn-primary"
                >
                  Lưu tỷ số
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
