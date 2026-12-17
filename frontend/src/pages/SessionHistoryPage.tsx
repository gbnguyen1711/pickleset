/**
 * Club session history page ("Lịch sử giao lưu", retaining the latest 10 sessions per club).
 * Features lazy-loaded accordion summaries, one-tap PNG summary export, direct navigation back
 * into `SessionLivePage`, and multi-select batch deletion (plus Host-only "Delete All").
 */
import { useState } from 'react';
import { CheckCircle, Clock, Download, NavArrowDown, Play, Trash, Xmark } from 'iconoir-react';
import { api } from '../api';
import { downloadSessionSummaryPng } from '../lib/canvasExport';
import { formatSessionDateTime, type SessionDetail, type SessionSummary } from '../types';

interface Props {
  clubId: number;
  clubName: string;
  canDeleteAll: boolean;
  sessions: SessionSummary[];
  onOpenLiveSession: (detail: SessionDetail) => void;
  onSessionsDeleted: (deletedIds: number[] | 'ALL') => Promise<void>;
}

export function SessionHistoryPage({
  clubId,
  clubName,
  canDeleteAll,
  sessions,
  onOpenLiveSession,
  onSessionsDeleted,
}: Props) {
  const [expandedId, setExpandedId] = useState<number | null>(null);
  // Cache fetched full SessionDetail objects by session ID so re-expanding a row avoids duplicate API calls.
  const [detailsById, setDetailsById] = useState<Record<number, SessionDetail>>({});
  const [loadingId, setLoadingId] = useState<number | null>(null);
  // Multi-select mode repurposes row clicks as selection toggles for batch deletion.
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleSelect(sessionId: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(sessionId)) next.delete(sessionId);
      else next.add(sessionId);
      return next;
    });
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedIds(new Set());
  }

  /** Deletes all checked sessions in one batch call, warning if any selected session is currently LIVE. */
  async function handleDeleteSelected() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    const hasLive = sessions.some((s) => selectedIds.has(s.id) && s.status === 'LIVE');
    const liveWarn = hasLive ? '\nLưu ý: Có buổi đang diễn ra (Đang đấu) trong danh sách chọn.' : '';
    if (
      !confirm(
        `Xóa ${ids.length} buổi giao lưu đã chọn?${liveWarn}\nDanh bạ thành viên và trình độ vẫn được giữ nguyên.`
      )
    ) {
      return;
    }

    setDeleting(true);
    setError(null);
    try {
      await api.deleteSessions(clubId, ids);
      setDetailsById((prev) => {
        const next = { ...prev };
        ids.forEach((id) => delete next[id]);
        return next;
      });
      if (expandedId !== null && selectedIds.has(expandedId)) {
        setExpandedId(null);
      }
      exitSelectMode();
      await onSessionsDeleted(ids);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa buổi đã chọn.');
    } finally {
      setDeleting(false);
    }
  }

  /** Deletes the club's entire session history (HOST-only; club roster and ratings remain intact). */
  async function handleDeleteAll() {
    if (sessions.length === 0) return;
    if (
      !confirm(
        `Xóa toàn bộ ${sessions.length} buổi giao lưu trong lịch sử CLB "${clubName}"?\nThao tác này không thể hoàn tác. Danh bạ thành viên và trình độ vẫn được giữ nguyên.`
      )
    ) {
      return;
    }

    setDeleting(true);
    setError(null);
    try {
      await api.deleteAllSessions(clubId);
      setDetailsById({});
      setExpandedId(null);
      exitSelectMode();
      await onSessionsDeleted('ALL');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa toàn bộ lịch sử.');
    } finally {
      setDeleting(false);
    }
  }

  /** In select mode toggles the row checkbox; otherwise expands the accordion and lazily fetches session details. */
  async function toggleRow(sessionId: number) {
    if (selectMode) {
      toggleSelect(sessionId);
      return;
    }
    if (expandedId === sessionId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(sessionId);
    if (detailsById[sessionId]) return;

    setLoadingId(sessionId);
    setError(null);
    try {
      const detail = await api.getSession(sessionId);
      setDetailsById((prev) => ({ ...prev, [sessionId]: detail }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được chi tiết buổi giao lưu.');
    } finally {
      setLoadingId(null);
    }
  }

  const allSelected = sessions.length > 0 && selectedIds.size === sessions.length;

  return (
    <div className="animate-stage-in space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Lịch sử đấu ({sessions.length}/10)</h2>
          <p className="text-xs text-secondary">
            {clubName} · Chạm buổi để xem nhanh
          </p>
        </div>

        {sessions.length > 0 && (
          <button
            type="button"
            onClick={() => {
              if (selectMode) {
                exitSelectMode();
              } else {
                setExpandedId(null);
                setSelectMode(true);
              }
            }}
            className={`min-h-[42px] px-3.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border transition shrink-0 ${
              selectMode
                ? 'border-strong bg-elevated text-primary'
                : 'border-subtle bg-card text-secondary hover:text-status-danger hover:border-status-danger/40'
            }`}
          >
            {selectMode ? <Xmark className="w-4 h-4" /> : <Trash className="w-4 h-4" />}
            <span>{selectMode ? 'Hủy' : 'Chọn xóa'}</span>
          </button>
        )}
      </div>

      {selectMode && sessions.length > 0 && (
        <div className="animate-stage-in ps-card p-3 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              if (allSelected) setSelectedIds(new Set());
              else setSelectedIds(new Set(sessions.map((s) => s.id)));
            }}
            className="text-xs font-medium text-accent hover:underline px-1"
          >
            {allSelected ? 'Bỏ chọn tất cả' : `Chọn tất cả (${sessions.length})`}
          </button>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              disabled={deleting || selectedIds.size === 0}
              onClick={handleDeleteSelected}
              className="flex-1 sm:flex-none min-h-[40px] px-3 rounded-xl text-xs font-medium bg-status-danger-bg text-status-danger border border-status-danger/30 disabled:opacity-45 inline-flex items-center justify-center gap-1.5 transition"
            >
              <Trash className="w-3.5 h-3.5" />
              <span>Xóa đã chọn ({selectedIds.size})</span>
            </button>

            {canDeleteAll && (
              <button
                type="button"
                disabled={deleting}
                onClick={handleDeleteAll}
                className="flex-1 sm:flex-none ps-btn-secondary !min-h-[40px] px-3 text-xs font-medium text-status-danger disabled:opacity-45"
              >
                Xóa toàn bộ
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-status-danger-bg border border-status-danger/30 text-xs text-status-danger font-medium">
          {error}
        </div>
      )}

      {sessions.length === 0 ? (
        <div className="ps-card p-8 text-center space-y-2">
          <Clock className="w-8 h-8 text-muted mx-auto" />
          <p className="text-sm font-medium">Chưa có buổi giao lưu nào được ghi nhận</p>
          <p className="text-xs text-secondary">
            Tạo buổi chơi đầu tiên ở tab Sân CLB để bắt đầu lưu lịch sử 10 buổi gần nhất.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {sessions.map((s) => {
            const isOpen = !selectMode && expandedId === s.id;
            const isSelected = selectedIds.has(s.id);
            const detail = detailsById[s.id];
            const isLoading = loadingId === s.id;

            const borderClass =
              s.status === 'LIVE'
                ? 'border-l-[3px] border-l-status-available'
                : s.status === 'DRAFT'
                ? 'border-l-[3px] border-l-status-full'
                : 'border-l-[3px] border-l-status-danger';

            return (
              <div
                key={s.id}
                className={`ps-card overflow-hidden transition-colors ${borderClass} ${
                  selectMode && isSelected ? 'border-accent-border bg-accent-soft/40' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleRow(s.id)}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-elevated/60 transition"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {selectMode && (
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition ${
                          isSelected
                            ? 'text-accent'
                            : 'border border-strong bg-card'
                        }`}
                      >
                        {isSelected && <CheckCircle className="w-5 h-5" />}
                      </span>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            s.status === 'LIVE'
                              ? 'bg-status-available animate-live-dot'
                              : s.status === 'DRAFT'
                              ? 'bg-status-full'
                              : 'bg-status-danger'
                          }`}
                        />
                        <span className="font-medium text-sm sm:text-base truncate">{s.title}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-secondary tabular-nums mt-1">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {formatSessionDateTime(s.scheduledStartAt ?? s.createdAt)}
                        </span>
                        <span>·</span>
                        <span>{s.mode === 'OPEN_PLAY' ? 'Xé vé' : 'Sân CLB'}</span>
                        <span>·</span>
                        <span>{(s.durationMinutes / 60).toFixed(1).replace('.0', '')}h</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium ${
                        s.status === 'LIVE'
                          ? 'bg-status-available-bg text-status-available'
                          : s.status === 'DRAFT'
                          ? 'bg-status-full-bg text-status-full'
                          : 'bg-status-danger-bg text-status-danger'
                      }`}
                    >
                      {s.status === 'LIVE' ? 'Đang diễn ra' : s.status === 'DRAFT' ? 'Chưa bắt đầu' : 'Đã kết thúc'}
                    </span>
                    {!selectMode && (
                      <NavArrowDown
                        className={`w-4 h-4 text-secondary transition-transform duration-200 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="animate-stage-in border-t border-subtle p-4 space-y-3 bg-main">
                    {isLoading || !detail ? (
                      <p className="text-xs text-secondary text-center py-3">
                        Đang tải tóm tắt buổi đấu...
                      </p>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                          <span className="px-2.5 py-1 rounded-lg ps-elevated font-medium">
                            {detail.participants.length} VĐV
                          </span>
                          <span className="px-2.5 py-1 rounded-lg ps-elevated font-medium">
                            {detail.courts.length} sân
                          </span>
                          <span className="px-2.5 py-1 rounded-lg ps-elevated font-medium text-status-available">
                            {detail.stats.completedMatches}/{detail.stats.totalMatches} trận xong
                          </span>
                          {detail.stats.leaderboard
                            .filter((r) => r.mvp)
                            .map((mvp) => (
                              <span
                                key={mvp.playerId}
                                className="px-2.5 py-1 rounded-lg bg-status-playing-bg text-status-playing font-medium"
                              >
                                MVP: {mvp.name}
                              </span>
                            ))}
                        </div>

                        <div className="flex items-center gap-2 sm:justify-end">
                          <button
                            type="button"
                            onClick={() => downloadSessionSummaryPng(detail)}
                            className="flex-1 sm:flex-none ps-btn-secondary !min-h-[44px] !px-3.5 text-xs flex items-center justify-center gap-1.5"
                          >
                            <Download className="w-4 h-4" />
                            <span>Tải ảnh</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenLiveSession(detail)}
                            className="flex-1 sm:flex-none ps-btn-primary !min-h-[44px] !px-4 text-xs flex items-center justify-center gap-1.5"
                          >
                            <Play className="w-4 h-4" />
                            <span>{s.status === 'ENDED' ? 'Xem bảng đầy đủ' : 'Vào điều phối'}</span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
