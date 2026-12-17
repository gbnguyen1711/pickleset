/**
 * Unified live court coordinator, schedule/score board, and end-of-session summary page.
 * Operates in three modes via props:
 * 1. Authenticated Club Admin (`isAdmin && !isStateless`): mutates backend via `api.*` and polls every 15s.
 * 2. Offline Quick Lobby (`isAdmin && isStateless`): delegates mutations & Undo to `localHandlers`.
 * 3. Public Spectator (`!isAdmin` with `publicCode`): read-only view refreshed every 15s via public API.
 * Includes live per-court elapsed timers, 1-tap player swap, Undo stack, post-session rating suggestions,
 * PNG leaderboard export, and a VND court/ball cost splitter.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Calculator,
  Check,
  CheckCircle,
  Clock,
  Community,
  ControlSlider,
  Copy,
  DataTransferBoth,
  Download,
  EditPencil,
  Lock,
  Minus,
  Plus,
  Refresh,
  Restart,
  ShareAndroid,
  StatsUpSquare,
  TriangleFlag,
  Undo,
  UserPlus,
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
  type CourtView,
  type MatchView,
  type ParticipantView,
  type Player,
  type PlayerSessionStatus,
  type RatingDisplayMode,
  type SessionDetail,
} from '../types';
import { PlayerNameWithBadges } from '../components/PlayerNameWithBadges';
import { SkillSelfCheckModal } from '../components/SkillSelfCheckModal';
import { downloadSessionSummaryPng } from '../lib/canvasExport';

interface LocalHandlers {
  completeMatch: (matchId: number, scoreA?: number, scoreB?: number) => void;
  updateScore: (matchId: number, scoreA: number, scoreB: number) => void;
  regenerate: () => void;
  swapPlayer: (matchId: number, outPlayerId: number, inPlayerId: number) => void;
  addDropIn: (guestName: string, recRating: number) => void;
  updateParticipant: (
    playerId: number,
    patch: { status?: PlayerSessionStatus; ticketPaid?: boolean }
  ) => void;
  endSession: () => void;
  resetSession: () => void;
}

// Discriminated union of reversible server-side mutations tracked for the Club Admin Undo button.
type UndoAction =
  | { kind: 'COMPLETE_MATCH'; matchId: number }
  | { kind: 'SWAP'; matchId: number; prevOutId: number; prevInId: number }
  | { kind: 'PARTICIPANT'; playerId: number; prevStatus: PlayerSessionStatus; prevPaid: boolean };

interface Props {
  initialDetail?: SessionDetail;
  externalDetail?: SessionDetail;
  publicCode?: string;
  isAdmin: boolean;
  isStateless?: boolean;
  canUndoExternal?: boolean;
  onUndoExternal?: () => void;
  onRequestLogin?: () => void;
  localHandlers?: LocalHandlers;
  clubPlayers?: Player[];
  onClubRosterChanged?: () => Promise<void>;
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

function hhmmToMinutes(hhmm?: string | null): number | null {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map((n) => parseInt(n, 10));
  return h * 60 + m;
}

function formatCourtWindow(open?: string | null, close?: string | null): string | null {
  if (open && close) return `${open} – ${close}`;
  if (open) return `Từ ${open}`;
  if (close) return `Đến ${close}`;
  return null;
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
  externalDetail,
  publicCode,
  isAdmin,
  isStateless = false,
  canUndoExternal = false,
  onUndoExternal,
  onRequestLogin,
  localHandlers,
  clubPlayers = [],
  onClubRosterChanged,
  onDetailUpdated,
  ratingMode,
  onRatingModeChange,
}: Props) {
  // In stateless mode `externalDetail` is the single source of truth; in API mode `internalDetail` holds polled/mutated state.
  const [internalDetail, setInternalDetail] = useState<SessionDetail | null>(initialDetail ?? null);
  const detail = externalDetail ?? internalDetail;

  const [tab, setTab] = useState<'courts' | 'matches' | 'stats'>(() =>
    initialDetail?.session.status === 'ENDED' ? 'stats' : 'courts'
  );
  const [matchFilter, setMatchFilter] = useState<'QUEUED' | 'PLAYING' | 'COMPLETED'>(() =>
    initialDetail?.session.status === 'ENDED' ? 'COMPLETED' : 'PLAYING'
  );
  const [scoreModalMatch, setScoreModalMatch] = useState<MatchView | null>(null);
  const [scoreA, setScoreA] = useState('11');
  const [scoreB, setScoreB] = useState('8');

  const [swapTarget, setSwapTarget] = useState<{ match: MatchView; outId: number; outName: string } | null>(null);
  const [showSelfCheck, setShowSelfCheck] = useState(false);
  const [showShareLoginPrompt, setShowShareLoginPrompt] = useState(false);
  const [undoStack, setUndoStack] = useState<UndoAction[]>([]);
  const [upgradedIds, setUpgradedIds] = useState<Set<number>>(new Set());

  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [showCostCalc, setShowCostCalc] = useState(() => initialDetail?.session.status === 'ENDED');
  const [courtFee, setCourtFee] = useState('600000');
  const [ballFee, setBallFee] = useState('0');
  const [splitCount, setSplitCount] = useState<number | null>(null);

  const [guestName, setGuestName] = useState('');
  const [guestRating, setGuestRating] = useState('3.00');
  const [showAttendanceModal, setShowAttendanceModal] = useState(false);
  const [draftAttendance, setDraftAttendance] = useState<Record<number, 'ABSENT' | 'READY' | 'LEFT'>>({});
  const [attendanceModalError, setAttendanceModalError] = useState<string | null>(null);
  const [modalGuestName, setModalGuestName] = useState('');
  const [modalGuestRating, setModalGuestRating] = useState('3.00');
  const [cancelModal, setCancelModal] = useState<{ match: MatchView; countMatch: boolean | null } | null>(null);
  const [closeCourtTarget, setCloseCourtTarget] = useState<CourtView | null>(null);
  const [showAddCourtModal, setShowAddCourtModal] = useState(false);
  const [newCourtName, setNewCourtName] = useState('');
  const [newCourtOpenTime, setNewCourtOpenTime] = useState('');
  const [newCourtCloseTime, setNewCourtCloseTime] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const busyRef = useRef(false);
  busyRef.current = busy;
  const refreshingRef = useRef(false);

  function applyDetail(next: SessionDetail) {
    setInternalDetail(next);
    onDetailUpdated?.(next);
  }

  async function refresh() {
    if (isStateless || busyRef.current || refreshingRef.current) return;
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

  // Visibility-aware polling: pauses when screen is locked/backgrounded, skips while a mutation is in flight,
  // and immediately syncs when the user returns to the tab.
  useEffect(() => {
    if (isStateless) return;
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
  }, [publicCode, isStateless, isAdmin]);

  // 1-second clock tick drives the live `MM:SS` elapsed timer only while the session is active & visible.
  useEffect(() => {
    if (detail?.session.status === 'ENDED') return;
    const tick = setInterval(() => {
      if (!document.hidden) setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(tick);
  }, [detail?.session.status]);

  // Once a session ends, the "courts" tab is hidden; automatically pivot to the summary "stats" tab.
  useEffect(() => {
    if (detail?.session.status === 'ENDED') {
      if (tab === 'courts') setTab('stats');
      setMatchFilter('COMPLETED');
    }
  }, [detail?.session.status, tab]);

  if (!detail) {
    return <div className="p-8 text-center text-sm text-secondary">{error ? error : 'Đang tải bảng đấu...'}</div>;
  }

  const isEnded = detail.session.status === 'ENDED';
  const isDraft = detail.session.status === 'DRAFT' && detail.matches.length === 0;
  const scheduledIso = detail.session.scheduledStartAt ?? detail.session.createdAt;
  const vnNow = getVietnamNowParts(nowMs);
  const startComp = describeStartComparison(scheduledIso, nowMs);
  const targetScore = detail.session.targetScore ?? 11;
  const defaultWinScore = String(targetScore);
  const defaultLoseScore = targetScore >= 15 ? '11' : '8';
  const openCourts = detail.courts.filter((c) => c.active !== false);
  const closedCourts = detail.courts.filter((c) => c.active === false);
  const hardCap = detail.courts.length * 10;
  const canUndo = isStateless ? canUndoExternal : undoStack.length > 0;

  const participantById = new Map<number, ParticipantView>(
    detail.participants.map((p) => [p.playerId, p])
  );
  const presentCount = detail.participants.filter(
    (p) => p.status !== 'ABSENT' && p.status !== 'LEFT'
  ).length;
  const playingCourtByPlayerId = new Map<number, string>();
  for (const m of detail.matches) {
    if (m.status === 'PLAYING') {
      playingCourtByPlayerId.set(m.teamAP1.id, m.courtName);
      playingCourtByPlayerId.set(m.teamAP2.id, m.courtName);
      playingCourtByPlayerId.set(m.teamBP1.id, m.courtName);
      playingCourtByPlayerId.set(m.teamBP2.id, m.courtName);
    }
  }
  const unlistedClubPlayers = !isStateless
    ? clubPlayers.filter((cp) => !cp.guest && !participantById.has(cp.id))
    : [];

  // Per-court chronological 1-based match numbering ("Trận 1", "Trận 2", ...) + 3-column grouping for Tab 2
  const courtOrderById = new Map<number, number>(
    detail.courts.map((c) => [c.id, c.displayOrder])
  );
  const matchNumberById = new Map<number, number>();
  const nextQueuedIdByCourt = new Map<number, number>();
  const queuePosById = new Map<number, number>();
  for (const c of detail.courts) {
    const courtMatches = detail.matches.filter((m) => m.courtId === c.id);
    const completedOnCourt = courtMatches
      .filter((m) => m.status === 'COMPLETED')
      .sort((a, b) => {
        const ta = a.completedAt ? new Date(a.completedAt).getTime() : 0;
        const tb = b.completedAt ? new Date(b.completedAt).getTime() : 0;
        return ta - tb || a.roundOrder - b.roundOrder || a.id - b.id;
      });
    const playingOnCourt = courtMatches
      .filter((m) => m.status === 'PLAYING')
      .sort((a, b) => a.roundOrder - b.roundOrder || a.id - b.id);
    const queuedOnCourt = courtMatches
      .filter((m) => m.status === 'QUEUED')
      .sort((a, b) => a.roundOrder - b.roundOrder || a.id - b.id);
    if (queuedOnCourt.length > 0) {
      nextQueuedIdByCourt.set(c.id, queuedOnCourt[0].id);
    }
    queuedOnCourt.forEach((m, qIdx) => {
      queuePosById.set(m.id, qIdx);
    });
    const orderedOnCourt = [...completedOnCourt, ...playingOnCourt, ...queuedOnCourt];
    orderedOnCourt.forEach((m, idx) => {
      matchNumberById.set(m.id, idx + 1);
    });
  }

  // Sort queued matches by per-court queue depth first (all "Sắp vào" matches across courts at the top),
  // then by court order so upcoming slots across courts always appear side-by-side from nearest to furthest.
  const queuedMatches = detail.matches
    .filter((m) => m.status === 'QUEUED')
    .sort(
      (a, b) =>
        (queuePosById.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
          (queuePosById.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
        (courtOrderById.get(a.courtId) ?? 0) - (courtOrderById.get(b.courtId) ?? 0) ||
        a.id - b.id
    );
  const playingMatchesList = detail.matches
    .filter((m) => m.status === 'PLAYING')
    .sort(
      (a, b) =>
        (courtOrderById.get(a.courtId) ?? 0) - (courtOrderById.get(b.courtId) ?? 0) ||
        a.roundOrder - b.roundOrder ||
        a.id - b.id
    );
  const completedMatchesList = detail.matches
    .filter((m) => m.status === 'COMPLETED')
    .sort((a, b) => {
      const ta = a.completedAt ? new Date(a.completedAt).getTime() : 0;
      const tb = b.completedAt ? new Date(b.completedAt).getTime() : 0;
      return tb - ta || b.roundOrder - a.roundOrder || b.id - a.id;
    });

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
    const activeCourt = playingCourtByPlayerId.get(p.playerId);
    if (activeCourt && (targetChoice === 'LEFT' || targetChoice === 'ABSENT')) {
      setAttendanceModalError(
        `${p.name} đang đánh ở ${activeCourt} — vui lòng đổi người, tick xong trận hoặc hủy cặp đấu trước.`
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
    if (!detail || isStateless) return;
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

  async function handleAddExistingMemberInModal(playerId: number) {
    if (!detail || isStateless) return;
    setAttendanceModalError(null);
    setBusy(true);
    try {
      const updated = await api.addParticipant(detail.session.id, {
        existingPlayerId: playerId,
        ticketPaid: true,
      });
      applyDetail(updated);
      setDraftAttendance((prev) => ({ ...prev, [playerId]: 'READY' }));
    } catch (err) {
      setAttendanceModalError(
        err instanceof Error ? err.message : 'Không thêm được thành viên vào buổi.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleAddModalGuest(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || isStateless || !modalGuestName.trim()) return;
    setAttendanceModalError(null);
    setBusy(true);
    try {
      const existingIds = new Set(detail.participants.map((p) => p.playerId));
      const parsed = parseFloat(modalGuestRating) || 3.0;
      const updated = await api.addParticipant(detail.session.id, {
        guestName: modalGuestName.trim(),
        recRating: parsed,
        ticketPaid: true,
      });
      applyDetail(updated);
      setDraftAttendance((prev) => {
        const next = { ...prev };
        for (const p of updated.participants) {
          if (!existingIds.has(p.playerId)) {
            next[p.playerId] = 'READY';
          }
        }
        return next;
      });
      setModalGuestName('');
      await onClubRosterChanged?.();
    } catch (err) {
      setAttendanceModalError(err instanceof Error ? err.message : 'Không thêm được khách.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmCancelMatch() {
    if (!detail || !cancelModal || cancelModal.countMatch === null || isStateless) return;
    const targetMatchId = cancelModal.match.id;
    const countIt = cancelModal.countMatch;
    setError(null);
    setBusy(true);
    try {
      const updated = await api.cancelMatch(detail.session.id, targetMatchId, countIt);
      setUndoStack((prev) =>
        prev.filter((a) => !('matchId' in a) || a.matchId !== targetMatchId)
      );
      applyDetail(updated);
      setCancelModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể hủy cặp đấu.');
      setCancelModal(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleCourtStateChange(
    courtId: number,
    action: 'OPEN' | 'CLOSE_NOW' | 'CLOSE_AFTER_MATCH'
  ) {
    if (!detail || isStateless) return;
    setError(null);
    setBusy(true);
    try {
      const updated = await api.updateCourtState(detail.session.id, courtId, action);
      applyDetail(updated);
      setCloseCourtTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không cập nhật được trạng thái sân.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddCourtMidSession(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || isStateless) return;
    setError(null);
    setBusy(true);
    try {
      const updated = await api.addCourt(detail.session.id, {
        name: newCourtName.trim() || `Sân ${detail.courts.length + 1}`,
        active: true,
        scheduledOpenTime: newCourtOpenTime.trim() || undefined,
        scheduledCloseTime: newCourtCloseTime.trim() || undefined,
      });
      applyDetail(updated);
      setShowAddCourtModal(false);
      setNewCourtName('');
      setNewCourtOpenTime('');
      setNewCourtCloseTime('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thêm được sân mới.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyLink() {
    if (!detail) return;
    if (isStateless) {
      setShowShareLoginPrompt(true);
      return;
    }
    const publicUrl = `${window.location.origin}/s/${detail.session.publicCode}`;
    await navigator.clipboard.writeText(publicUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleCompleteMatch(match: MatchView, withScore: boolean) {
    if (!detail) return;
    setError(null);
    if (isStateless && localHandlers) {
      localHandlers.completeMatch(
        match.id,
        withScore ? parseInt(scoreA, 10) || 0 : undefined,
        withScore ? parseInt(scoreB, 10) || 0 : undefined
      );
      setScoreModalMatch(null);
      return;
    }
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
    if (isStateless && localHandlers) {
      localHandlers.updateScore(match.id, sA, sB);
      setScoreModalMatch(null);
      return;
    }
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

  /** Reverses the most recent action: pops the snapshot stack in stateless mode, or invokes the inverse API endpoint. */
  async function handleUndo() {
    if (!detail) return;
    setError(null);
    if (isStateless) {
      onUndoExternal?.();
      return;
    }
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setBusy(true);
    try {
      let updated: SessionDetail;
      if (last.kind === 'COMPLETE_MATCH') {
        updated = await api.undoMatch(detail.session.id, last.matchId);
      } else if (last.kind === 'SWAP') {
        updated = await api.swapPlayer(detail.session.id, last.matchId, last.prevInId, last.prevOutId);
      } else {
        updated = await api.updateParticipant(detail.session.id, last.playerId, {
          status: last.prevStatus,
          ticketPaid: last.prevPaid,
        });
      }
      setUndoStack((prev) => prev.slice(0, -1));
      applyDetail(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể hoàn tác thao tác vừa rồi.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSwap(inPlayerId: number) {
    if (!detail || !swapTarget) return;
    setError(null);
    try {
      if (isStateless && localHandlers) {
        localHandlers.swapPlayer(swapTarget.match.id, swapTarget.outId, inPlayerId);
      } else {
        setBusy(true);
        const updated = await api.swapPlayer(
          detail.session.id,
          swapTarget.match.id,
          swapTarget.outId,
          inPlayerId
        );
        setUndoStack((prev) => [
          ...prev.slice(-9),
          {
            kind: 'SWAP',
            matchId: swapTarget.match.id,
            prevOutId: swapTarget.outId,
            prevInId: inPlayerId,
          },
        ]);
        applyDetail(updated);
      }
      setSwapTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đổi được người.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegenerate() {
    if (!detail) return;
    setError(null);
    try {
      if (isStateless && localHandlers) {
        localHandlers.regenerate();
        return;
      }
      setBusy(true);
      applyDetail(await api.generateMatches(detail.session.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xếp lại lịch.');
    } finally {
      setBusy(false);
    }
  }

  async function handleEndSession() {
    if (!detail) return;
    setError(null);
    try {
      if (isStateless && localHandlers) {
        localHandlers.endSession();
        setShowEndConfirm(false);
        setShowCostCalc(true);
        setTab('stats');
        return;
      }
      setBusy(true);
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
    try {
      if (isStateless && localHandlers) {
        localHandlers.resetSession();
        return;
      }
      setBusy(true);
      setUndoStack([]);
      applyDetail(await api.resetSession(detail.session.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể reset buổi chơi.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePaid(playerId: number, current: boolean) {
    if (!detail) return;
    const prev = detail.participants.find((p) => p.playerId === playerId);
    try {
      if (isStateless && localHandlers) {
        localHandlers.updateParticipant(playerId, { ticketPaid: !current });
        return;
      }
      const updated = await api.updateParticipant(detail.session.id, playerId, {
        ticketPaid: !current,
      });
      if (prev) {
        setUndoStack((s) => [
          ...s.slice(-9),
          { kind: 'PARTICIPANT', playerId, prevStatus: prev.status, prevPaid: prev.ticketPaid },
        ]);
      }
      applyDetail(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi cập nhật vé.');
    }
  }

  async function handleAddDropIn(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !guestName.trim()) return;
    setError(null);
    try {
      const parsed = parseFloat(guestRating) || 3.0;
      if (isStateless && localHandlers) {
        localHandlers.addDropIn(guestName.trim(), parsed);
        setGuestName('');
        return;
      }
      const updated = await api.addParticipant(detail.session.id, {
        guestName: guestName.trim(),
        recRating: parsed,
        ticketPaid: true,
      });
      applyDetail(updated);
      setGuestName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thêm được khách.');
    }
  }

  async function handleApplyRatingSuggestion(playerId: number, nextRating: number) {
    if (!detail || isStateless) return;
    const clubMember = clubPlayers.find((p) => p.id === playerId);
    if (!clubMember) return;
    try {
      await api.updatePlayer(detail.session.clubId, playerId, {
        name: clubMember.name,
        gender: clubMember.gender,
        recRating: nextRating,
        duprRating: clubMember.duprRating,
        guest: clubMember.guest,
        notes: clubMember.notes ?? undefined,
      });
      setUpgradedIds((prev) => new Set(prev).add(playerId));
      await onClubRosterChanged?.();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không cập nhật được trình.');
    }
  }

  // Heuristic REC rating adjustment hints for regular club members with >= 3 scored matches today:
  // +0.10 for dominant performance (>=75% win rate & >=+8 pt diff), -0.05 for tough sessions (<=20% & <=-12).
  const ratingSuggestions =
    !isStateless && isAdmin
      ? detail.stats.leaderboard
          .filter((row) => {
            if (upgradedIds.has(row.playerId)) return false;
            const p = detail.participants.find((x) => x.playerId === row.playerId);
            return p && !p.guest && row.scoredMatches >= 3 && row.recRating != null;
          })
          .map((row) => {
            const cur = row.recRating ?? 3.0;
            if (row.winRate >= 75 && row.pointDiff >= 8) {
              return {
                row,
                next: Math.min(6.0, Math.round((cur + 0.1) * 100) / 100),
                reason: `Thắng ${row.wins}/${row.scoredMatches} (${row.winRate}%), hiệu số +${row.pointDiff}`,
              };
            }
            if (row.winRate <= 20 && row.pointDiff <= -12) {
              return {
                row,
                next: Math.max(2.0, Math.round((cur - 0.05) * 100) / 100),
                reason: `Thắng ${row.wins}/${row.scoredMatches} (${row.winRate}%), hiệu số ${row.pointDiff}`,
              };
            }
            return null;
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
      : [];

  // Cost splitter: sanitizes VND inputs up to 9,999,999 đ and rounds each person's share up to the nearest 1,000 đ.
  const MAX_FEE = 9_999_999;

  function sanitizeFeeInput(raw: string): string {
    const digits = raw.replace(/\D/g, '');
    if (!digits) return '';
    const clamped = Math.min(MAX_FEE, parseInt(digits, 10));
    return String(clamped);
  }

  const activeHeadcount = Math.max(1, splitCount ?? detail.participants.length);
  const parsedCourtFee = Math.min(MAX_FEE, Math.max(0, parseInt(courtFee, 10) || 0));
  const parsedBallFee = Math.min(MAX_FEE, Math.max(0, parseInt(ballFee, 10) || 0));
  const totalFee = parsedCourtFee + parsedBallFee;
  const perPersonCost = totalFee > 0 ? Math.ceil(totalFee / activeHeadcount / 1000) * 1000 : 0;
  const paidCount = detail.participants.filter((p) => p.ticketPaid).length;
  const playingCount = detail.matches.filter((m) => m.status === 'PLAYING').length;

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
                {paidCount}/{detail.participants.length} người
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {detail.participants.map((p) => (
                <button
                  key={p.playerId}
                  type="button"
                  onClick={() => handleTogglePaid(p.playerId, p.ticketPaid)}
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border active:scale-95 transition ${
                    p.ticketPaid
                      ? 'bg-status-available-bg border-status-available/30 text-status-available'
                      : 'bg-card border-subtle text-secondary hover:text-primary'
                  }`}
                >
                  {p.ticketPaid && <CheckCircle className="w-3.5 h-3.5 shrink-0" />}
                  <span>{p.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  ) : null;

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
              {isStateless ? (
                <Lock className="w-3.5 h-3.5" />
              ) : copied ? (
                <Copy className="w-3.5 h-3.5" />
              ) : (
                <ShareAndroid className="w-3.5 h-3.5" />
              )}
              <span>{copied ? 'Đã chép link' : 'Link xem'}</span>
            </button>
          </div>
        </div>

        {/* Compact single-row session metadata (no boxy cards) */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-1 text-xs text-secondary tabular-nums">
          <span className="font-medium text-primary">{formatSessionDateTime(scheduledIso)}</span>
          <span className="text-muted">·</span>
          <span>
            {!isStateless
              ? `${presentCount}/${detail.participants.length} có mặt`
              : `${detail.participants.length}/${hardCap} người`}
          </span>
          <span className="text-muted">·</span>
          <span>
            {closedCourts.length > 0
              ? `${openCourts.length}/${detail.courts.length} sân mở`
              : `${detail.courts.length} sân`}
          </span>
          <span className="text-muted">·</span>
          <span>Chạm {targetScore}</span>
          <span className="text-muted">·</span>
          <span>
            {detail.session.balancedRatio}/{100 - detail.session.balancedRatio}
          </span>
        </div>

        {/* Admin Quick Action Toolbar */}
        {isAdmin && (
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 pt-2 border-t border-subtle">
            {!isStateless && !isEnded && (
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

      {/* TAB 1: LIVE COURTS (only shown when session is not ended) */}
      {!isEnded && tab === 'courts' && (
        <div className="space-y-3">
          {isDraft && !isEnded && (
            <div className="ps-card p-5 text-center space-y-3 border-l-[3px] border-l-status-full">
              {!isStateless ? (
                <>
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
                    <div className="space-y-3 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-w-md mx-auto">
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

                      {detail.courts.length > 1 && (
                        <div className="pt-2 border-t border-subtle/80 flex flex-wrap items-center justify-center gap-2">
                          {detail.courts.map((c) => {
                            const isOpen = c.active !== false;
                            const windowLabel = formatCourtWindow(
                              c.scheduledOpenTime,
                              c.scheduledCloseTime
                            );
                            return (
                              <button
                                key={c.id}
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  handleCourtStateChange(c.id, isOpen ? 'CLOSE_NOW' : 'OPEN')
                                }
                                className={`min-h-[36px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition tabular-nums ${
                                  isOpen
                                    ? 'bg-status-available-bg border-status-available/30 text-status-available'
                                    : 'bg-elevated border-subtle text-secondary hover:text-primary'
                                }`}
                              >
                                <span
                                  className={`w-2 h-2 rounded-full ${
                                    isOpen ? 'bg-status-available' : 'bg-status-full'
                                  }`}
                                />
                                <span>
                                  {c.name}
                                  {windowLabel ? ` (${windowLabel})` : ''}:{' '}
                                  {isOpen ? 'Mở ngay' : 'Chưa mở'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                isAdmin && (
                  <>
                    <p className="text-sm font-medium">Sẵn sàng xếp lịch thi đấu</p>
                    <button type="button" onClick={handleRegenerate} className="ps-btn-primary">
                      Xếp lịch thi đấu
                    </button>
                  </>
                )
              )}
            </div>
          )}

          {!isDraft && isAdmin && playingCount > 0 && (
            <p className="text-[11px] text-muted flex items-center gap-1 px-1">
              <DataTransferBoth className="w-3 h-3 shrink-0" />
              <span>Chạm tên VĐV trên sân để đổi người nhanh</span>
            </p>
          )}

          {!isDraft &&
            openCourts.map((court) => {
            const playing = detail.matches.find((m) => m.courtId === court.id && m.status === 'PLAYING');
            const nextUp = detail.matches.find((m) => m.courtId === court.id && m.status === 'QUEUED');
            const elapsed = playing ? formatElapsed(playing.startedAt, nowMs) : null;
            const courtWindow = formatCourtWindow(court.scheduledOpenTime, court.scheduledCloseTime);
            const nowMins = hhmmToMinutes(vnNow.timeLabel);
            const closeMins = hhmmToMinutes(court.scheduledCloseTime);
            const nearClose =
              !court.closingAfterMatch &&
              nowMins != null &&
              closeMins != null &&
              nowMins >= closeMins - 15;
            const canCloseCourt =
              isAdmin && !isStateless && !isEnded && !court.closingAfterMatch && openCourts.length > 1;

            const courtBorder = court.closingAfterMatch
              ? 'border-l-[3px] border-l-status-playing'
              : playing
              ? 'border-l-[3px] border-l-status-available'
              : isEnded
              ? 'border-l-[3px] border-l-status-danger'
              : 'border-l-[3px] border-l-status-full';

            return (
              <div key={court.id} className={`ps-card p-4 space-y-3 ${courtBorder}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        playing
                          ? 'bg-status-available animate-live-dot'
                          : isEnded
                          ? 'bg-status-danger'
                          : 'bg-status-full'
                      }`}
                    />
                    <span className="text-base font-semibold">{court.name}</span>
                    {courtWindow && (
                      <span className="text-xs text-secondary tabular-nums">{courtWindow}</span>
                    )}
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
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-2.5 py-0.5 rounded-md text-[11px] font-medium ${
                          playing.matchType === 'BALANCED'
                            ? 'bg-status-available-bg text-status-available'
                            : 'bg-status-playing-bg text-status-playing'
                        }`}
                      >
                        {playing.matchType === 'BALANCED' ? 'Cân trình' : 'Kéo trình'}
                      </span>
                      {canCloseCourt && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setCloseCourtTarget(court)}
                          className="min-h-[36px] px-3 rounded-xl border border-subtle bg-elevated hover:border-strong text-xs font-medium text-secondary hover:text-primary active:scale-95 transition"
                        >
                          Đóng sân
                        </button>
                      )}
                      {isAdmin && !isStateless && (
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
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-2.5 py-0.5 rounded-md text-[11px] font-medium ${
                          isEnded
                            ? 'bg-status-danger-bg text-status-danger'
                            : 'bg-status-full-bg text-status-full'
                        }`}
                      >
                        {isEnded ? 'Đã kết thúc' : 'Sân trống'}
                      </span>
                      {canCloseCourt && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleCourtStateChange(court.id, 'CLOSE_NOW')}
                          className="min-h-[36px] px-3 rounded-xl border border-subtle bg-elevated hover:border-strong text-xs font-medium text-secondary hover:text-primary active:scale-95 transition"
                        >
                          Đóng sân
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {!court.closingAfterMatch && nearClose && canCloseCourt && (
                  <div className="px-3 py-2 rounded-xl bg-status-playing-bg border border-status-playing/30 flex items-center justify-between gap-2 text-xs">
                    <span className="text-status-playing font-medium tabular-nums">
                      Sắp hết giờ sân ({court.scheduledCloseTime})
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        playing
                          ? setCloseCourtTarget(court)
                          : handleCourtStateChange(court.id, 'CLOSE_NOW')
                      }
                      className="px-2.5 py-1 rounded-lg bg-card border border-subtle text-primary font-medium hover:bg-elevated shrink-0"
                    >
                      {playing ? 'Đóng sau trận này' : 'Đóng sân'}
                    </button>
                  </div>
                )}

                {court.closingAfterMatch && (
                  <div className="px-3 py-2 rounded-xl bg-status-playing-bg border border-status-playing/30 flex items-center justify-between gap-2 text-xs">
                    <span className="text-status-playing font-medium">
                      Sẽ tự đóng sau trận này (không đôn thêm trận)
                    </span>
                    {isAdmin && !isStateless && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleCourtStateChange(court.id, 'OPEN')}
                        className="px-2.5 py-1 rounded-lg bg-card border border-subtle text-primary font-medium hover:bg-elevated shrink-0"
                      >
                        Hủy đóng
                      </button>
                    )}
                  </div>
                )}

                {playing ? (
                  <>
                    <div className="grid grid-cols-[1fr,auto,1fr] items-center gap-2 ps-subtle rounded-xl p-2.5 sm:p-3">
                      <div className="space-y-1.5 min-w-0">
                        {[playing.teamAP1, playing.teamAP2].map((slot) => {
                          const pMeta = !isStateless ? participantById.get(slot.id) : undefined;
                          return (
                            <button
                              key={slot.id}
                              type="button"
                              disabled={!isAdmin}
                              onClick={() =>
                                isAdmin && setSwapTarget({ match: playing, outId: slot.id, outName: slot.name })
                              }
                              title={isAdmin ? 'Chạm để đổi người nhanh' : undefined}
                              className={`w-full min-h-[44px] text-left rounded-xl px-2.5 py-1.5 flex flex-col justify-center transition ${
                                isAdmin
                                  ? 'bg-card border border-subtle/80 hover:border-accent-border hover:bg-accent-soft/40 active:scale-[0.98]'
                                  : ''
                              }`}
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
                            </button>
                          );
                        })}
                      </div>

                      <div className="px-1 sm:px-2 text-xs font-semibold text-muted">VS</div>

                      <div className="space-y-1.5 min-w-0">
                        {[playing.teamBP1, playing.teamBP2].map((slot) => {
                          const pMeta = !isStateless ? participantById.get(slot.id) : undefined;
                          return (
                            <button
                              key={slot.id}
                              type="button"
                              disabled={!isAdmin}
                              onClick={() =>
                                isAdmin && setSwapTarget({ match: playing, outId: slot.id, outName: slot.name })
                              }
                              title={isAdmin ? 'Chạm để đổi người nhanh' : undefined}
                              className={`w-full min-h-[44px] text-right rounded-xl px-2.5 py-1.5 flex flex-col items-end justify-center transition ${
                                isAdmin
                                  ? 'bg-card border border-subtle/80 hover:border-accent-border hover:bg-accent-soft/40 active:scale-[0.98]'
                                  : ''
                              }`}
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
                            </button>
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
                  <p className="text-xs text-secondary py-2">
                    {isEnded
                      ? 'Buổi giao lưu đã kết thúc.'
                      : 'Đang chờ đủ 4 người rảnh ngoài sân để tự động ghép cặp mới.'}
                  </p>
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
            );
          })}

          {!isDraft && closedCourts.length > 0 && !isEnded && (
            <div className="ps-card p-4 space-y-2.5 border-l-[3px] border-l-status-full">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">
                  Sân đang đóng / Chưa mở ({closedCourts.length})
                </span>
                <span className="text-[11px] text-secondary">Bấm Mở sân khi nhận sân</span>
              </div>
              <div className="space-y-2">
                {closedCourts.map((c) => {
                  const windowLabel = formatCourtWindow(c.scheduledOpenTime, c.scheduledCloseTime);
                  const nowMins = hhmmToMinutes(vnNow.timeLabel);
                  const openMins = hhmmToMinutes(c.scheduledOpenTime);
                  const closeMins = hhmmToMinutes(c.scheduledCloseTime);
                  const readyToOpenNow =
                    nowMins != null &&
                    openMins != null &&
                    nowMins >= openMins &&
                    (closeMins == null || nowMins < closeMins);

                  return (
                    <div
                      key={c.id}
                      className="px-3.5 py-2.5 rounded-xl ps-subtle flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-semibold text-primary truncate">{c.name}</p>
                          {windowLabel && (
                            <span className="text-xs text-secondary tabular-nums">
                              {windowLabel}
                            </span>
                          )}
                        </div>
                        <p
                          className={`text-[11px] mt-0.5 ${
                            readyToOpenNow ? 'text-accent font-semibold' : 'text-secondary'
                          }`}
                        >
                          {readyToOpenNow
                            ? `Đã đến giờ mở sân (${c.scheduledOpenTime})`
                            : 'Chưa xếp cặp vào sân này'}
                        </p>
                      </div>
                      {isAdmin && !isStateless && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleCourtStateChange(c.id, 'OPEN')}
                          className="min-h-[42px] px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-ink text-xs font-semibold shrink-0 active:scale-95 transition"
                        >
                          Mở sân ngay
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {!isDraft && isAdmin && !isEnded && (
            <div className="ps-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold">Điều phối nhanh tại sân</span>
                <div className="flex items-center gap-1.5">
                  {!isStateless && detail.courts.length < 12 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setNewCourtName(`Sân ${detail.courts.length + 1}`);
                        setNewCourtOpenTime(vnNow.timeLabel);
                        setNewCourtCloseTime('');
                        setShowAddCourtModal(true);
                      }}
                      className="ps-btn-secondary !min-h-[38px] text-xs flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5 text-accent" />
                      <span>Thêm sân</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleRegenerate}
                    className="ps-btn-secondary !min-h-[38px] text-xs flex items-center gap-1.5"
                  >
                    <Refresh className="w-3.5 h-3.5" />
                    <span>Tính lại lịch</span>
                  </button>
                </div>
              </div>

              <form onSubmit={handleAddDropIn} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Khách xé vé mới tới (Tên)"
                  className="ps-input w-full sm:flex-1"
                />
                <div className="flex gap-2">
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.05"
                    min="1.5"
                    max="6.5"
                    value={guestRating}
                    onChange={(e) => setGuestRating(e.target.value)}
                    aria-label="Trình khách xé vé"
                    className="ps-input w-24 tabular-nums text-center !px-2.5"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSelfCheck(true)}
                    title="Tự chấm nhanh 5 kỹ thuật"
                    className="ps-btn-secondary !px-3.5 text-accent shrink-0 flex items-center justify-center"
                  >
                    <ControlSlider className="w-4 h-4" />
                  </button>
                  <button
                    type="submit"
                    disabled={detail.participants.length >= hardCap}
                    className="ps-btn-primary flex-1 sm:flex-none !px-4 text-xs flex items-center justify-center gap-1.5 shrink-0"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Thêm khách</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {costSplitterCard}
        </div>
      )}

      {/* TAB 2: SCHEDULE & SCORES (1-column list with 3 filter options: Đang Chờ | Đang Đánh | Đã Đánh) */}
      {tab === 'matches' && (
        <div className="space-y-3">
          {/* 3-option filter bar */}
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

          {/* OPTION 1: ĐANG CHỜ (gần nhất -> xa nhất) */}
          {matchFilter === 'QUEUED' && (
            <div className="space-y-2.5">
              {queuedMatches.length === 0 ? (
                <div className="ps-card p-6 text-center text-xs text-secondary">
                  Không có trận đang chờ
                </div>
              ) : (
                queuedMatches.map((m) => {
                  const matchNum = matchNumberById.get(m.id) ?? m.roundOrder;
                  const isNextOnCourt = nextQueuedIdByCourt.get(m.courtId) === m.id;
                  return (
                    <div
                      key={m.id}
                      className={`ps-card p-3.5 space-y-2 ${
                        isNextOnCourt ? 'border-l-[3px] border-l-status-queue' : ''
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
                          {isNextOnCourt && (
                            <span className="px-1.5 py-0.5 rounded-md bg-status-queue-bg text-status-queue text-[10px] font-medium shrink-0">
                              Sắp vào
                            </span>
                          )}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-medium shrink-0 ${
                            m.matchType === 'BALANCED'
                              ? 'bg-status-available-bg text-status-available'
                              : 'bg-status-playing-bg text-status-playing'
                          }`}
                        >
                          {m.matchType === 'BALANCED' ? 'Cân trình' : 'Kéo trình'}
                        </span>
                      </div>

                      <div className="grid grid-cols-[1fr,auto,1fr] items-center gap-2 text-sm">
                        <div className="min-w-0 font-medium space-y-0.5 leading-snug">
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamAP1.name}
                              late={!isStateless && participantById.get(m.teamAP1.id)?.late}
                              leftEarly={!isStateless && participantById.get(m.teamAP1.id)?.leftEarly}
                            />
                          </div>
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamAP2.name}
                              late={!isStateless && participantById.get(m.teamAP2.id)?.late}
                              leftEarly={!isStateless && participantById.get(m.teamAP2.id)?.leftEarly}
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
                              late={!isStateless && participantById.get(m.teamBP1.id)?.late}
                              leftEarly={!isStateless && participantById.get(m.teamBP1.id)?.leftEarly}
                            />
                          </div>
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamBP2.name}
                              late={!isStateless && participantById.get(m.teamBP2.id)?.late}
                              leftEarly={!isStateless && participantById.get(m.teamBP2.id)?.leftEarly}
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
                  Hiện chưa có sân nào đang đánh
                </div>
              ) : (
                playingMatchesList.map((m) => {
                  const matchNum = matchNumberById.get(m.id) ?? m.roundOrder;
                  const elapsed = formatElapsed(m.startedAt, nowMs);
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
                          {(m.startedAt || elapsed) && (
                            <span className="inline-flex items-center gap-1 text-secondary tabular-nums shrink-0">
                              <Clock className="w-3 h-3" />
                              {m.startedAt ? formatTimeHHMM(m.startedAt) : ''}
                              {elapsed ? ` · ${elapsed}` : ''}
                            </span>
                          )}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-medium shrink-0 ${
                            m.matchType === 'BALANCED'
                              ? 'bg-status-available-bg text-status-available'
                              : 'bg-status-playing-bg text-status-playing'
                          }`}
                        >
                          {m.matchType === 'BALANCED' ? 'Cân trình' : 'Kéo trình'}
                        </span>
                      </div>

                      <div className="grid grid-cols-[1fr,auto,1fr] items-center gap-2 text-sm">
                        <div className="min-w-0 font-medium space-y-0.5 leading-snug">
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamAP1.name}
                              late={!isStateless && participantById.get(m.teamAP1.id)?.late}
                              leftEarly={!isStateless && participantById.get(m.teamAP1.id)?.leftEarly}
                            />
                          </div>
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamAP2.name}
                              late={!isStateless && participantById.get(m.teamAP2.id)?.late}
                              leftEarly={!isStateless && participantById.get(m.teamAP2.id)?.leftEarly}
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
                              late={!isStateless && participantById.get(m.teamBP1.id)?.late}
                              leftEarly={!isStateless && participantById.get(m.teamBP1.id)?.leftEarly}
                            />
                          </div>
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamBP2.name}
                              late={!isStateless && participantById.get(m.teamBP2.id)?.late}
                              leftEarly={!isStateless && participantById.get(m.teamBP2.id)?.leftEarly}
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

          {/* OPTION 3: ĐÃ ĐÁNH (gần nhất -> xa nhất) */}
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
                        <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${
                              m.matchType === 'BALANCED'
                                ? 'bg-status-available-bg text-status-available'
                                : 'bg-status-playing-bg text-status-playing'
                            }`}
                          >
                            {m.matchType === 'BALANCED' ? 'Cân trình' : 'Kéo trình'}
                          </span>
                          {!hasScore && (
                            <span className="px-2 py-0.5 rounded-md bg-status-full-bg text-status-full text-[11px] font-medium">
                              Chưa tỷ số
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-[1fr,auto,1fr] items-center gap-2 text-sm">
                        <div className="min-w-0 font-medium space-y-0.5 leading-snug">
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamAP1.name}
                              late={!isStateless && participantById.get(m.teamAP1.id)?.late}
                              leftEarly={!isStateless && participantById.get(m.teamAP1.id)?.leftEarly}
                            />
                          </div>
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamAP2.name}
                              late={!isStateless && participantById.get(m.teamAP2.id)?.late}
                              leftEarly={!isStateless && participantById.get(m.teamAP2.id)?.leftEarly}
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
                              late={!isStateless && participantById.get(m.teamBP1.id)?.late}
                              leftEarly={!isStateless && participantById.get(m.teamBP1.id)?.leftEarly}
                            />
                          </div>
                          <div>
                            <PlayerNameWithBadges
                              name={m.teamBP2.name}
                              late={!isStateless && participantById.get(m.teamBP2.id)?.late}
                              leftEarly={!isStateless && participantById.get(m.teamBP2.id)?.leftEarly}
                            />
                          </div>
                        </div>
                      </div>

                      {isAdmin && (
                        <div className={`grid gap-2 pt-1 border-t border-subtle/60 sm:flex sm:justify-end ${!isStateless ? 'grid-cols-2' : 'grid-cols-1'}`}>
                          {!isStateless && (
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
                          )}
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
              <p className="text-xs text-secondary">
                Xuất ảnh bảng xếp hạng & MVP
              </p>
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
                {detail.stats.completedMatches}/{detail.stats.totalMatches}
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

          {ratingSuggestions.length > 0 && (
            <div className="ps-card p-4 space-y-2.5 border-accent-border">
              <div className="flex items-center gap-1.5 text-xs font-medium text-accent">
                <StatsUpSquare className="w-4 h-4" />
                <span>Gợi ý cập nhật trình từ kết quả hôm nay</span>
              </div>
              {ratingSuggestions.map(({ row, next, reason }) => (
                <div
                  key={row.playerId}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl ps-subtle text-xs"
                >
                  <div>
                    <span className="font-medium">{row.name}</span>{' '}
                    <span className="text-secondary tabular-nums">
                      ({row.recRating?.toFixed(2)} → {next.toFixed(2)})
                    </span>
                    <p className="text-[11px] text-secondary">{reason}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleApplyRatingSuggestion(row.playerId, next)}
                    className="ps-btn-primary !min-h-[34px] !px-3 text-xs shrink-0"
                  >
                    Cập nhật {next.toFixed(2)}
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="ps-card overflow-hidden">
            {(() => {
              const lateCount = !isStateless
                ? detail.stats.leaderboard.filter((r) => r.late).length
                : 0;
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
                const pMeta = !isStateless ? participantById.get(row.playerId) : undefined;
                const isLate = !isStateless && Boolean(row.late || pMeta?.late);
                const isLeftEarly = !isStateless && Boolean(row.leftEarly || pMeta?.leftEarly);
                const arrival = isLate
                  ? describeArrivalOffset(scheduledIso, pMeta?.checkedInAt)
                  : null;
                const lateLabel =
                  arrival && arrival.kind === 'LATE'
                    ? `Đến ${arrival.label.toLowerCase()}`
                    : 'Đến muộn';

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
                      {(() => {
                        const offset = !isStateless ? (pMeta?.fairnessOffset ?? 0) : 0;
                        const label =
                          offset > 0
                            ? `${row.matchesPlayed}/${row.matchesPlayed + offset} trận`
                            : `${row.matchesPlayed} trận`;
                        return (
                          <span
                            title={
                              offset > 0
                                ? `Đã đánh ${row.matchesPlayed} trận (nếu đến đúng giờ là ${row.matchesPlayed + offset} trận)`
                                : undefined
                            }
                            className="px-2.5 py-1 rounded-lg bg-elevated text-xs font-medium tabular-nums text-center whitespace-nowrap"
                          >
                            {label}
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {costSplitterCard}
        </div>
      )}

      {/* Modals rendered via Portal into document.body (bottom sheet on mobile, centered dialog on desktop) */}
      {swapTarget &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
            <div className="animate-modal-pop w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-card p-5 modal-safe-bottom sm:pb-5 border-t sm:border border-subtle space-y-3 max-h-[85vh] flex flex-col">
              <div className="w-10 h-1 rounded-full bg-border-strong mx-auto -mt-1 sm:hidden shrink-0" />
              <div className="flex items-center justify-between shrink-0">
                <h3 className="text-base font-semibold">Thay cho {swapTarget.outName}</h3>
                <button
                  type="button"
                  onClick={() => setSwapTarget(null)}
                  aria-label="Đóng"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-secondary hover:bg-elevated"
                >
                  <Xmark className="w-5 h-5" />
                </button>
              </div>
              <p className="text-xs text-secondary shrink-0">Chọn người đang rảnh vào thay:</p>
              <div className="divide-y divide-subtle overflow-y-auto flex-1">
                {(() => {
                  const candidates = detail.participants
                    .filter((p) => {
                      const inMatch = [
                        swapTarget.match.teamAP1.id,
                        swapTarget.match.teamAP2.id,
                        swapTarget.match.teamBP1.id,
                        swapTarget.match.teamBP2.id,
                      ];
                      if (inMatch.includes(p.playerId)) return false;
                      if (p.status === 'LEFT' || p.status === 'ABSENT') return false;
                      if (
                        swapTarget.match.status === 'PLAYING' &&
                        playingCourtByPlayerId.has(p.playerId)
                      ) {
                        return false;
                      }
                      return true;
                    })
                    .sort((a, b) => a.matchesPlayed - b.matchesPlayed);

                  if (candidates.length === 0) {
                    return (
                      <p className="py-4 text-center text-xs text-secondary">
                        Hiện không có VĐV nào đang rảnh bên ngoài.
                      </p>
                    );
                  }

                  return candidates.map((candidate) => (
                    <button
                      key={candidate.playerId}
                      type="button"
                      onClick={() => handleSwap(candidate.playerId)}
                      className="w-full min-h-[48px] py-2.5 px-2.5 flex items-center justify-between text-left hover:bg-elevated active:bg-accent-soft rounded-xl transition"
                    >
                      <div>
                        <PlayerNameWithBadges
                          name={candidate.name}
                          late={!isStateless && candidate.late}
                          leftEarly={!isStateless && candidate.leftEarly}
                          className="text-sm font-medium"
                        />
                        <span className="text-xs text-secondary ml-2 tabular-nums">
                          ({formatRating(candidate.recRating, candidate.duprRating, ratingMode)})
                        </span>
                      </div>
                      <span className="text-xs text-secondary tabular-nums shrink-0">
                        {candidate.matchesPlayed} trận
                      </span>
                    </button>
                  ));
                })()}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Attendance / Check-in & Early-Leave Modal (Club Sessions) */}
      {showAttendanceModal &&
        !isStateless &&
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
                    · Muộn &gt; 20p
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
                  const activeCourt = playingCourtByPlayerId.get(p.playerId);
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
                          {activeCourt ? (
                            <span className="text-status-playing font-medium">
                              Đang đánh · {activeCourt}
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
                          } ${activeCourt || p.matchesPlayed > 0 ? 'opacity-45' : ''}`}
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
                          } ${!canChooseLeft || activeCourt ? 'opacity-45' : ''}`}
                        >
                          Về sớm
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {detail.participants.length < hardCap && (
                <div className="pt-2.5 border-t border-subtle space-y-2 shrink-0">
                  <p className="text-[11px] font-medium text-secondary">
                    Bổ sung người đến thêm ({detail.participants.length}/{hardCap})
                  </p>
                  {unlistedClubPlayers.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                      {unlistedClubPlayers.map((cp) => (
                        <button
                          key={cp.id}
                          type="button"
                          disabled={busy}
                          onClick={() => handleAddExistingMemberInModal(cp.id)}
                          className="min-h-[36px] px-2.5 rounded-xl border border-subtle bg-elevated hover:border-accent-border text-xs flex items-center gap-1 transition"
                        >
                          <Plus className="w-3.5 h-3.5 text-accent" />
                          <span>{cp.name}</span>
                          <span className="text-[11px] text-secondary tabular-nums">
                            ({formatRating(cp.recRating, cp.duprRating, ratingMode)})
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  <form onSubmit={handleAddModalGuest} className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={modalGuestName}
                      onChange={(e) => setModalGuestName(e.target.value)}
                      placeholder="Khách vãng lai (Tên)"
                      className="ps-input w-full sm:flex-1 !min-h-[42px]"
                    />
                    <div className="flex gap-2">
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.05"
                        min="1.5"
                        max="6.5"
                        value={modalGuestRating}
                        onChange={(e) => setModalGuestRating(e.target.value)}
                        aria-label="Trình khách vãng lai"
                        className="ps-input w-24 tabular-nums text-center !min-h-[42px] !px-2"
                      />
                      <button
                        type="submit"
                        disabled={busy || !modalGuestName.trim()}
                        className="ps-btn-secondary flex-1 sm:flex-none !min-h-[42px] !px-3.5 text-xs flex items-center justify-center gap-1 shrink-0 disabled:opacity-40"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Thêm khách</span>
                      </button>
                    </div>
                  </form>
                </div>
              )}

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
        !isStateless &&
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

      {/* Close Playing Court Confirmation Modal */}
      {closeCourtTarget &&
        !isStateless &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
            <div className="animate-modal-pop w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-card p-5 modal-safe-bottom sm:pb-5 border-t sm:border border-subtle space-y-3.5">
              <div className="w-10 h-1 rounded-full bg-border-strong mx-auto -mt-1 sm:hidden" />
              <h3 className="text-base font-semibold">Đóng {closeCourtTarget.name}?</h3>
              <p className="text-xs text-secondary leading-relaxed">
                Sân đang có trận đấu dở. Bấm{' '}
                <strong className="font-medium text-primary">Đóng sau trận này</strong> để trận hiện tại đánh hết rồi tự động đóng sân và gom 4 người về quay vòng ở sân còn lại.
              </p>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setCloseCourtTarget(null)}
                  className="flex-1 min-h-[48px] ps-btn-secondary"
                >
                  Quay lại
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    handleCourtStateChange(closeCourtTarget.id, 'CLOSE_AFTER_MATCH')
                  }
                  className="flex-1 min-h-[48px] ps-btn-primary"
                >
                  {busy ? 'Đang lưu...' : 'Đóng sau trận này'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Add Court Mid-Session Modal */}
      {showAddCourtModal &&
        !isStateless &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
            <form
              onSubmit={handleAddCourtMidSession}
              className="animate-modal-pop w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-card p-5 modal-safe-bottom sm:pb-5 border-t sm:border border-subtle space-y-3.5"
            >
              <div className="w-10 h-1 rounded-full bg-border-strong mx-auto -mt-1 sm:hidden" />
              <h3 className="text-base font-semibold">Thêm sân mới giữa buổi</h3>
              <p className="text-xs text-secondary">
                Sân mới sẽ mở ngay và tự ghép 4 người đang nghỉ vào đánh nếu đủ người.
              </p>
              <input
                type="text"
                required
                value={newCourtName}
                onChange={(e) => setNewCourtName(e.target.value)}
                placeholder="VD: Sân 3"
                className="ps-input w-full"
              />
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="min-w-0">
                  <label className="block text-secondary mb-1">Giờ mở (tuỳ chọn)</label>
                  <input
                    type="time"
                    value={newCourtOpenTime}
                    onChange={(e) => setNewCourtOpenTime(e.target.value)}
                    className="ps-input w-full tabular-nums !px-2.5"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-secondary mb-1">Giờ đóng (tuỳ chọn)</label>
                  <input
                    type="time"
                    value={newCourtCloseTime}
                    onChange={(e) => setNewCourtCloseTime(e.target.value)}
                    className="ps-input w-full tabular-nums !px-2.5"
                  />
                </div>
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setShowAddCourtModal(false)}
                  className="flex-1 min-h-[48px] ps-btn-secondary"
                >
                  Hủy
                </button>
                <button type="submit" disabled={busy} className="flex-1 min-h-[48px] ps-btn-primary">
                  {busy ? 'Đang mở...' : 'Mở sân ngay'}
                </button>
              </div>
            </form>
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
                Đã xong{' '}
                <span className="tabular-nums font-medium text-primary">
                  {detail.stats.completedMatches}/{detail.stats.totalMatches}
                </span>{' '}
                trận
                {playingCount > 0 ? ` (còn ${playingCount} sân đang đánh)` : ''}. Đóng các lượt chờ để chốt MVP và chia tiền.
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

      {/* Share Link Login Prompt */}
      {showShareLoginPrompt &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
            <div className="animate-modal-pop w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-card p-5 modal-safe-bottom sm:pb-5 border-t sm:border border-subtle space-y-3">
              <div className="w-10 h-1 rounded-full bg-border-strong mx-auto -mt-1 sm:hidden" />
              <h3 className="text-base font-semibold">Chia sẻ Link xem sân</h3>
              <p className="text-xs text-secondary leading-relaxed">
                Đăng nhập tài khoản CLB để tạo link công khai cho mọi người cùng xem lịch đấu.
              </p>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowShareLoginPrompt(false)}
                  className="flex-1 min-h-[48px] ps-btn-secondary"
                >
                  Để sau
                </button>
                {onRequestLogin && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowShareLoginPrompt(false);
                      onRequestLogin();
                    }}
                    className="flex-1 min-h-[48px] ps-btn-primary"
                  >
                    Đăng nhập ngay
                  </button>
                )}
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

      {showSelfCheck && (
        <SkillSelfCheckModal
          onApply={(val) => {
            setGuestRating(val.toFixed(2));
            setShowSelfCheck(false);
          }}
          onClose={() => setShowSelfCheck(false)}
        />
      )}
    </div>
  );
}
