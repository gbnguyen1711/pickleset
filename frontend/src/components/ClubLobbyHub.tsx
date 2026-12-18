import {
  ArrowRight,
  Clock,
  ControlSlider,
  Group,
  Plus,
} from 'iconoir-react';
import {
  formatSessionDateTime,
  type Club,
  type SessionSummary,
} from '../types';

export type MainHubSection = 'live' | 'history' | 'roster' | 'quiz';

interface Props {
  displayName: string;
  selectedClub: Club | null;
  playersCount: number;
  sessions: SessionSummary[];
  onNavigate: (section: MainHubSection) => void;
  onCreateSession: () => void;
  onOpenLiveSession: (sessionId: number) => void;
}

/**
 * Authenticated Bento Lobby ("Menu chính") with one primary club-court card
 * and clean, thumb-friendly feature tiles for Thành viên, Lịch sử đấu, and Đo trình độ.
 */
export function ClubLobbyHub({
  displayName,
  selectedClub,
  playersCount,
  sessions,
  onNavigate,
  onCreateSession,
  onOpenLiveSession,
}: Props) {
  const liveSession = sessions.find((s) => s.status === 'LIVE') ?? null;
  const draftSession = !liveSession ? sessions.find((s) => s.status === 'DRAFT') ?? null : null;

  return (
    <div className="animate-stage-in space-y-4">
      <div className="space-y-0.5 px-0.5">
        <p className="text-xs text-secondary">
          {selectedClub ? selectedClub.name : 'Chào mừng trở lại'}
        </p>
        <h1 className="text-xl font-semibold">
          Hôm nay đánh sân nào, {displayName}?
        </h1>
      </div>

      {/* Primary Hero Card (Full-width) */}
      {selectedClub ? (
        liveSession ? (
          <div className="ps-card p-5 border-l-[3px] border-l-status-available space-y-4">
            <div className="min-w-0 space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-status-available-bg text-status-available text-[11px] font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-status-available animate-live-dot" />
                <span>Đang diễn ra</span>
              </div>
              <h2 className="text-base sm:text-lg font-semibold truncate">{liveSession.title}</h2>
              <p className="text-xs text-secondary tabular-nums">
                {formatSessionDateTime(liveSession.scheduledStartAt ?? liveSession.createdAt)} · Chạm{' '}
                {liveSession.targetScore ?? 11}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => onOpenLiveSession(liveSession.id)}
                className="flex-1 min-h-[48px] ps-btn-primary inline-flex items-center justify-center gap-1.5"
              >
                <span>Tiếp tục điều phối sân</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onCreateSession}
                className="min-h-[46px] ps-btn-secondary inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Buổi mới</span>
              </button>
            </div>
          </div>
        ) : draftSession ? (
          <div className="ps-card p-5 border-l-[3px] border-l-status-full space-y-4">
            <div className="min-w-0 space-y-1">
              <span className="inline-block px-2.5 py-0.5 rounded-full bg-status-full-bg text-status-full text-[11px] font-medium">
                Chưa bắt đầu
              </span>
              <h2 className="text-base sm:text-lg font-semibold truncate">{draftSession.title}</h2>
              <p className="text-xs text-secondary tabular-nums">
                Lịch đánh: {formatSessionDateTime(draftSession.scheduledStartAt ?? draftSession.createdAt)} · Chạm{' '}
                {draftSession.targetScore ?? 11}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => onOpenLiveSession(draftSession.id)}
                className="flex-1 min-h-[48px] ps-btn-primary inline-flex items-center justify-center gap-1.5"
              >
                <span>Vào điểm danh & Xếp lịch</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onCreateSession}
                className="min-h-[46px] ps-btn-secondary inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Buổi mới</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="ps-card p-5 border-l-[3px] border-l-accent space-y-4">
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-medium text-accent">Sân CLB</p>
              <h2 className="text-base sm:text-lg font-semibold">
                Điều phối sân CLB
              </h2>
              <p className="text-xs text-secondary">
                1 sân (4–10 người) · Chu kỳ cân kèo xoay vòng đều trận
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={onCreateSession}
                className="flex-1 min-h-[48px] ps-btn-primary inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Tạo buổi mới</span>
              </button>
              {sessions.length > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate('live')}
                  className="min-h-[46px] ps-btn-secondary inline-flex items-center justify-center gap-1.5 shrink-0"
                >
                  <span>Mở buổi gần nhất</span>
                </button>
              )}
            </div>
          </div>
        )
      ) : (
        <button
          type="button"
          onClick={() => onNavigate('live')}
          className="w-full ps-card p-5 border-l-[3px] border-l-accent hover:border-strong text-left flex items-center justify-between gap-4 active:scale-[0.99] transition"
        >
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-medium text-accent">Bắt đầu quản lý CLB</p>
            <h2 className="text-base sm:text-lg font-semibold">Tạo Câu Lạc Bộ Mới Của Bạn</h2>
            <p className="text-xs text-secondary">
              Quản lý thành viên, lịch sử và link xem sân
            </p>
          </div>
          <ArrowRight className="w-5 h-5 text-accent shrink-0" />
        </button>
      )}

      {/* Bento Feature Tiles */}
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('roster')}
          className="ps-card p-4 sm:p-5 text-left space-y-3 hover:border-strong active:scale-[0.98] transition flex flex-col justify-between min-h-[124px]"
        >
          <Group className="w-5 h-5 text-accent" />
          <div>
            <p className="text-sm sm:text-base font-semibold">Thành viên</p>
            <p className="text-xs text-secondary tabular-nums mt-0.5">
              {selectedClub ? `${playersCount} VĐV trong CLB` : 'Chưa tạo CLB'}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('history')}
          className="ps-card p-4 sm:p-5 text-left space-y-3 hover:border-strong active:scale-[0.98] transition flex flex-col justify-between min-h-[124px]"
        >
          <Clock className="w-5 h-5 text-primary" />
          <div>
            <p className="text-sm sm:text-base font-semibold">Lịch sử đấu</p>
            <p className="text-xs text-secondary tabular-nums mt-0.5">
              {selectedClub ? `${sessions.length}/10 buổi gần nhất` : 'Chưa tạo CLB'}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('quiz')}
          className="col-span-2 ps-card p-4 sm:p-5 text-left hover:border-strong active:scale-[0.99] transition flex items-center justify-between gap-4 min-h-[88px]"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <ControlSlider className="w-5 h-5 text-status-queue shrink-0" />
            <div className="min-w-0">
              <p className="text-sm sm:text-base font-semibold">Đo trình độ</p>
              <p className="text-xs text-secondary mt-0.5">Chấm 5 kỹ thuật & xuất ảnh thẻ VĐV</p>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-secondary shrink-0" />
        </button>
      </div>
    </div>
  );
}
