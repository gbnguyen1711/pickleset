/**
 * Single-court club session creation form ("Tạo buổi mới", 4-10 players).
 * Configures title, Vietnam scheduled date/time, target winning score (11/15),
 * duration, court name, and 4-10 club members, then saves in DRAFT for check-in.
 */
import { useState } from 'react';
import { Check, Minus, Plus, WarningTriangle } from 'iconoir-react';
import { api } from '../api';
import {
  formatRating,
  formatSessionDateTime,
  getVietnamNowParts,
  type Club,
  type Player,
  type RatingDisplayMode,
  type SessionDetail,
} from '../types';

const MIN_PLAYERS = 4;
const MAX_PLAYERS = 10;

interface Props {
  club: Club;
  players: Player[];
  ratingMode: RatingDisplayMode;
  onSessionCreated: (detail: SessionDetail) => void;
}

export function SessionBuilderPage({
  club,
  players,
  ratingMode,
  onSessionCreated,
}: Props) {
  const [title, setTitle] = useState('Giao lưu tối nay');
  const [sessionDateStr, setSessionDateStr] = useState(() => getVietnamNowParts().dateInput);
  const [startTimeStr, setStartTimeStr] = useState(() => getVietnamNowParts().timeInput);
  const [durationHours, setDurationHours] = useState(3);
  const [durationInput, setDurationInput] = useState('3');
  const [targetScore, setTargetScore] = useState<11 | 15>(15);
  const [courtName, setCourtName] = useState('Sân 1');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(
    () => new Set(players.slice(0, MAX_PLAYERS).map((p) => p.id))
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isUnderMin = selectedIds.size < MIN_PLAYERS;

  function togglePlayer(id: number) {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      next.delete(id);
      setError(null);
    } else {
      if (next.size >= MAX_PLAYERS) {
        setError(`1 sân chỉ tối đa ${MAX_PLAYERS} người chơi.`);
        return;
      }
      next.add(id);
      setError(null);
    }
    setSelectedIds(next);
  }

  function handleDurationChange(nextHours: number) {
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

  async function handleSaveSession(e: React.FormEvent) {
    e.preventDefault();
    if (selectedIds.size < MIN_PLAYERS) {
      setError(`Vui lòng chọn ít nhất ${MIN_PLAYERS} thành viên để tạo buổi.`);
      return;
    }
    if (selectedIds.size > MAX_PLAYERS) {
      setError(`1 sân chỉ cho phép tối đa ${MAX_PLAYERS} người chơi.`);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const vnDate = sessionDateStr || getVietnamNowParts().dateInput;
      const vnTime = startTimeStr || getVietnamNowParts().timeInput;
      const scheduledIsoVn = `${vnDate}T${vnTime}:00+07:00`;
      const created = await api.createSession(club.id, {
        title: title.trim() || 'Buổi giao lưu CLB',
        durationMinutes: Math.round(durationHours * 60),
        courtName: courtName.trim() || 'Sân 1',
        playerIds: Array.from(selectedIds),
        scheduledStartAt: scheduledIsoVn,
        deferCheckIn: true,
        targetScore,
      });
      onSessionCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu buổi chơi.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSaveSession} className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Tạo buổi mới</h2>
        <span className="text-xs text-secondary">{club.name}</span>
      </div>

      <div className="ps-card p-4 space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1">Tên buổi chơi</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="ps-input w-full"
          />
        </div>

        <div className="space-y-1.5">
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
            <div className="min-w-0">
              <label className="block text-sm font-medium mb-1">Ngày đánh</label>
              <input
                type="date"
                required
                value={sessionDateStr}
                onChange={(e) => setSessionDateStr(e.target.value)}
                className="ps-input w-full !px-2.5 sm:!px-3.5 tabular-nums"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-sm font-medium mb-1">Giờ đánh</label>
              <input
                type="time"
                required
                value={startTimeStr}
                onChange={(e) => setStartTimeStr(e.target.value)}
                className="ps-input w-full !px-2.5 sm:!px-3.5 tabular-nums"
              />
            </div>
          </div>
          <p className="text-[11px] text-secondary tabular-nums">
            Lịch đánh:{' '}
            <span className="font-medium text-primary">
              {formatSessionDateTime(`${sessionDateStr}T${startTimeStr || '00:00'}:00+07:00`)}
            </span>{' '}
            (Giờ VN · trễ &gt; 15p gắn nhãn Muộn)
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1.5">Thể thức điểm</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTargetScore(11)}
              className={`min-h-[50px] px-3.5 py-2 rounded-xl border text-left transition ${
                targetScore === 11
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-subtle text-primary hover:bg-elevated'
              }`}
            >
              <div className="text-sm font-semibold">Chạm 11 điểm</div>
              <p className={`text-[11px] mt-0.5 ${targetScore === 11 ? 'opacity-85' : 'text-secondary'}`}>
                Nhịp nhanh (~15–18p)
              </p>
            </button>
            <button
              type="button"
              onClick={() => setTargetScore(15)}
              className={`min-h-[50px] px-3.5 py-2 rounded-xl border text-left transition ${
                targetScore === 15
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-subtle text-primary hover:bg-elevated'
              }`}
            >
              <div className="text-sm font-semibold">Chạm 15 điểm</div>
              <p className={`text-[11px] mt-0.5 ${targetScore === 15 ? 'opacity-85' : 'text-secondary'}`}>
                Tiêu chuẩn CLB (~20–22p)
              </p>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-sm font-medium mb-1">Thời lượng (giờ)</label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleDurationChange(durationHours - 0.5)}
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
                className="ps-input w-full text-center font-medium tabular-nums"
              />
              <button
                type="button"
                onClick={() => handleDurationChange(durationHours + 0.5)}
                disabled={durationHours >= 10}
                aria-label="Tăng 0.5 giờ"
                className="ps-btn-secondary !min-h-[46px] !min-w-[46px] !px-0 flex items-center justify-center shrink-0"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">Tên sân (1 sân)</label>
            <input
              type="text"
              value={courtName}
              onChange={(e) => setCourtName(e.target.value)}
              placeholder="Sân 1"
              className="ps-input w-full"
            />
          </div>
        </div>
      </div>

      {/* Attendance Roster Selection (4-10 players) */}
      <div className="ps-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">
            Người tham gia ({selectedIds.size}/{MAX_PLAYERS} người)
          </span>
          <div className="flex gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                setSelectedIds(new Set(players.slice(0, MAX_PLAYERS).map((p) => p.id)));
                setError(null);
              }}
              className="text-accent font-medium hover:underline"
            >
              Chọn tối đa ({Math.min(players.length, MAX_PLAYERS)})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-secondary hover:underline"
            >
              Bỏ chọn
            </button>
          </div>
        </div>

        {players.length < MIN_PLAYERS && (
          <div className="p-3 rounded-xl bg-status-playing-bg border border-status-playing/30 flex items-start gap-2 text-xs text-status-playing">
            <WarningTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              CLB hiện mới có {players.length} thành viên. Cần ít nhất {MIN_PLAYERS} thành viên trong danh bạ để tạo buổi.
            </span>
          </div>
        )}

        <div className="divide-y divide-subtle max-h-[50vh] overflow-y-auto">
          {players.map((p) => {
            const checked = selectedIds.has(p.id);
            return (
              <div key={p.id} className="flex items-center justify-between py-2 gap-2">
                <button
                  type="button"
                  onClick={() => togglePlayer(p.id)}
                  className="flex items-center gap-3 flex-1 text-left min-h-[46px] min-w-0"
                >
                  <span
                    className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition ${
                      checked ? 'bg-accent border-accent text-accent-ink' : 'border-strong'
                    }`}
                  >
                    {checked && <Check className="w-4 h-4" />}
                  </span>
                  <span className="text-sm font-medium truncate">{p.name}</span>
                  <span className="text-xs text-secondary tabular-nums shrink-0">
                    {formatRating(p.recRating, p.duprRating, ratingMode)}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-status-danger-bg border border-status-danger/30 text-xs text-status-danger font-medium">
          {error}
        </div>
      )}

      <button
        type="submit"
        disabled={submitting || isUnderMin}
        className="w-full min-h-[52px] ps-btn-primary !rounded-2xl text-base disabled:opacity-50"
      >
        {submitting
          ? 'Đang lưu thông tin...'
          : isUnderMin
          ? `Chọn thêm ${MIN_PLAYERS - selectedIds.size} người (tối thiểu ${MIN_PLAYERS})`
          : 'Lưu thông tin buổi'}
      </button>
    </form>
  );
}
