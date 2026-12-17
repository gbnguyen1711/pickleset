/**
 * Club session creation wizard ("Tạo buổi mới").
 * Configures session mode (CLUB vs OPEN_PLAY), rotation mode (SHARED_POOL vs PER_COURT),
 * duration, Balanced/Mentor-Mix ratio, court names, and attending players (including quick walk-in guests),
 * then creates the session and immediately triggers initial match generation.
 */
import { useState } from 'react';
import { Check, Community, ControlSlider, Label, Minus, Plus, WarningTriangle, Xmark } from 'iconoir-react';
import { api } from '../api';
import {
  formatRating,
  formatSessionDateTime,
  getVietnamNowParts,
  type Club,
  type CourtRotationMode,
  type Player,
  type RatingDisplayMode,
  type SessionDetail,
  type SessionMode,
} from '../types';
import { SkillSelfCheckModal } from '../components/SkillSelfCheckModal';

interface Props {
  club: Club;
  players: Player[];
  ratingMode: RatingDisplayMode;
  onSessionCreated: (detail: SessionDetail) => void;
  onPlayerAdded: () => Promise<void>;
}

function addHoursToHHMM(hhmm: string, hours: number): string {
  const parts = hhmm.split(':');
  if (parts.length !== 2) return hhmm;
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const total = ((h * 60 + m + Math.round(hours * 60)) % (24 * 60) + 24 * 60) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function SessionBuilderPage({
  club,
  players,
  ratingMode,
  onSessionCreated,
  onPlayerAdded,
}: Props) {
  const [title, setTitle] = useState('Giao lưu tối nay');
  const [sessionDateStr, setSessionDateStr] = useState(() => getVietnamNowParts().dateInput);
  const [startTimeStr, setStartTimeStr] = useState(() => getVietnamNowParts().timeInput);
  const [mode, setMode] = useState<SessionMode>('CLUB');
  const [rotationMode, setRotationMode] = useState<CourtRotationMode>('SHARED_POOL');
  const [durationHours, setDurationHours] = useState(3);
  const [durationInput, setDurationInput] = useState('3');
  const [targetScore, setTargetScore] = useState<11 | 15>(11);
  const [balancedRatio, setBalancedRatio] = useState(70);
  const [courtNames, setCourtNames] = useState<string[]>(['Sân 1', 'Sân 2']);
  const [courtInitialActive, setCourtInitialActive] = useState<boolean[]>([true, true]);
  const [courtOpenTimes, setCourtOpenTimes] = useState<string[]>(() => {
    const start = getVietnamNowParts().timeInput;
    return [start, start];
  });
  const [courtCloseTimes, setCourtCloseTimes] = useState<string[]>(() => {
    const end = addHoursToHHMM(getVietnamNowParts().timeInput, 3);
    return [end, end];
  });
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => {
    const cap = 2 * 10;
    return new Set(players.slice(0, cap).map((p) => p.id));
  });
  const [courtAssign, setCourtAssign] = useState<Record<number, number>>({});
  const [guestName, setGuestName] = useState('');
  const [guestRating, setGuestRating] = useState('3.00');
  const [showSelfCheck, setShowSelfCheck] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Hard cap: 10 players/court (backend limit); soft warning above 8 players/court to avoid long bench waits.
  const hardMax = courtNames.length * 10;
  const recommendedMax = courtNames.length * 8;
  const isOverRecommended = selectedIds.size > recommendedMax;

  function togglePlayer(id: number) {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      next.delete(id);
      setError(null);
    } else {
      if (next.size >= hardMax) {
        setError(`${courtNames.length} sân chỉ tối đa ${hardMax} người (10 người/sân).`);
        return;
      }
      next.add(id);
      setError(null);
    }
    setSelectedIds(next);
  }

  function addCourt() {
    if (courtNames.length >= 12) return;
    setCourtNames([...courtNames, `Sân ${courtNames.length + 1}`]);
    setCourtInitialActive([...courtInitialActive, true]);
    setCourtOpenTimes([...courtOpenTimes, startTimeStr]);
    setCourtCloseTimes([...courtCloseTimes, addHoursToHHMM(startTimeStr, durationHours)]);
  }

  /** Removes a court and trims the selected player set if it now exceeds the reduced hard cap. */
  function removeCourt(idx: number) {
    if (courtNames.length <= 1) return;
    const nextCourts = courtNames.filter((_, i) => i !== idx);
    const nextActive = courtInitialActive.filter((_, i) => i !== idx);
    const nextOpens = courtOpenTimes.filter((_, i) => i !== idx);
    const nextCloses = courtCloseTimes.filter((_, i) => i !== idx);
    if (!nextActive.some(Boolean) && nextActive.length > 0) {
      nextActive[0] = true;
    }
    setCourtNames(nextCourts);
    setCourtInitialActive(nextActive);
    setCourtOpenTimes(nextOpens);
    setCourtCloseTimes(nextCloses);
    const nextCap = nextCourts.length * 10;
    if (selectedIds.size > nextCap) {
      setSelectedIds(new Set(Array.from(selectedIds).slice(0, nextCap)));
    }
  }

  function handleSessionStartTimeChange(nextStart: string) {
    const prevEnd = addHoursToHHMM(startTimeStr, durationHours);
    const nextEnd = addHoursToHHMM(nextStart, durationHours);
    setCourtOpenTimes((prev) => prev.map((t) => (t === startTimeStr ? nextStart : t)));
    setCourtCloseTimes((prev) => prev.map((t) => (t === prevEnd ? nextEnd : t)));
    setStartTimeStr(nextStart);
  }

  function handleDurationChange(nextHours: number) {
    const clamped = Math.max(0.5, Math.min(10, Math.round(nextHours * 2) / 2));
    const prevEnd = addHoursToHHMM(startTimeStr, durationHours);
    const nextEnd = addHoursToHHMM(startTimeStr, clamped);
    setCourtCloseTimes((prev) => prev.map((t) => (t === prevEnd ? nextEnd : t)));
    setDurationHours(clamped);
    setDurationInput(String(clamped));
  }

  function handleDurationTextChange(raw: string) {
    // Allow clearing or typing decimal comma/dot freely on mobile before clamping on blur
    const cleaned = raw.replace(',', '.');
    if (!/^\d*\.?\d*$/.test(cleaned)) return;
    setDurationInput(raw);
    const parsed = parseFloat(cleaned);
    if (!Number.isNaN(parsed) && parsed >= 0.5 && parsed <= 10) {
      const prevEnd = addHoursToHHMM(startTimeStr, durationHours);
      const nextEnd = addHoursToHHMM(startTimeStr, parsed);
      setCourtCloseTimes((prev) => prev.map((t) => (t === prevEnd ? nextEnd : t)));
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
    const prevEnd = addHoursToHHMM(startTimeStr, durationHours);
    const nextEnd = addHoursToHHMM(startTimeStr, clamped);
    setCourtCloseTimes((prev) => prev.map((t) => (t === prevEnd ? nextEnd : t)));
    setDurationHours(clamped);
    setDurationInput(String(clamped));
  }

  function handleCourtOpenTimeChange(idx: number, nextOpen: string) {
    setCourtOpenTimes((prev) => prev.map((t, i) => (i === idx ? nextOpen : t)));
    // Smart helper: if a court is scheduled to open LATER than session start time, auto-mark "Mở sau"
    // as long as another court remains open from the start.
    if (nextOpen && startTimeStr && nextOpen > startTimeStr) {
      setCourtInitialActive((prev) => {
        const otherOpen = prev.some((v, i) => i !== idx && v);
        if (!otherOpen) return prev;
        return prev.map((v, i) => (i === idx ? false : v));
      });
    } else if (nextOpen && startTimeStr && nextOpen <= startTimeStr) {
      setCourtInitialActive((prev) => prev.map((v, i) => (i === idx ? true : v)));
    }
  }

  function toggleCourtInitialActive(idx: number) {
    const isCurrentlyOpen = courtInitialActive[idx] ?? true;
    if (isCurrentlyOpen) {
      const openCount = courtInitialActive.filter(Boolean).length;
      if (openCount <= 1) {
        setError('Cần ít nhất 1 sân mở từ đầu.');
        return;
      }
    }
    setError(null);
    setCourtInitialActive((prev) => prev.map((v, i) => (i === idx ? !v : v)));
  }

  /** Creates a walk-in guest in the club roster and auto-checks them into the current session draft. */
  async function handleQuickAddGuest() {
    if (!guestName.trim()) return;
    if (selectedIds.size >= hardMax) {
      setError(`${courtNames.length} sân đã đạt tối đa ${hardMax} người.`);
      return;
    }
    setError(null);
    try {
      const created = await api.createPlayer(club.id, {
        name: guestName.trim(),
        gender: 'UNSPECIFIED',
        recRating: parseFloat(guestRating) || 3.0,
        duprRating: null,
        guest: true,
      });
      setGuestName('');
      const next = new Set(selectedIds);
      next.add(created.id);
      setSelectedIds(next);
      await onPlayerAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thêm được khách.');
    }
  }

  /** Saves session configuration in DRAFT with deferred check-in; pairing runs later after court check-in. */
  async function handleCreateAndGenerate(e: React.FormEvent) {
    e.preventDefault();
    if (selectedIds.size > hardMax) {
      setError(`${courtNames.length} sân chỉ tối đa ${hardMax} người (10 người/sân).`);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const vnDate = sessionDateStr || getVietnamNowParts().dateInput;
      const vnTime = startTimeStr || getVietnamNowParts().timeInput;
      // Anchor explicitly to Vietnam timezone (+07:00) so late/early comparison matches real-time VN clock.
      const scheduledIsoVn = `${vnDate}T${vnTime}:00+07:00`;
      const created = await api.createSession(club.id, {
        title: title.trim() || 'Buổi chơi Pickleball',
        mode,
        courtRotationMode: rotationMode,
        durationMinutes: Math.round(durationHours * 60),
        maxPlayersPerCourt: 8,
        balancedRatio,
        courtNames: courtNames.map((c) => c.trim()).filter(Boolean),
        playerIds: Array.from(selectedIds),
        playerCourtIndex: rotationMode === 'PER_COURT' ? courtAssign : undefined,
        scheduledStartAt: scheduledIsoVn,
        deferCheckIn: true,
        targetScore,
        minutesPerMatch: targetScore === 15 ? 22 : 18,
        courtInitialActive,
        courtOpenTimes: courtOpenTimes.map((t) => (t?.trim() ? t.trim() : null)),
        courtCloseTimes: courtCloseTimes.map((t) => (t?.trim() ? t.trim() : null)),
      });
      onSessionCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu buổi chơi.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleCreateAndGenerate} className="space-y-4">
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
                onChange={(e) => handleSessionStartTimeChange(e.target.value)}
                className="ps-input w-full !px-2.5 sm:!px-3.5 tabular-nums"
              />
            </div>
          </div>
          <p className="text-[11px] text-secondary tabular-nums">
            Lịch đánh:{' '}
            <span className="font-medium text-primary">
              {formatSessionDateTime(`${sessionDateStr}T${startTimeStr || '00:00'}:00+07:00`)}
            </span>{' '}
            (Giờ VN)
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMode('CLUB')}
            className={`min-h-[52px] px-3.5 rounded-xl border text-left transition ${
              mode === 'CLUB'
                ? 'border-accent bg-accent text-accent-ink'
                : 'border-subtle text-primary hover:bg-elevated'
            }`}
          >
            <div className="flex items-center gap-1.5 text-sm font-medium">
              <Community className="w-4 h-4" />
              <span>Sân CLB</span>
            </div>
            <p className={`text-[11px] mt-0.5 ${mode === 'CLUB' ? 'opacity-80' : 'text-secondary'}`}>
              Thành viên quen mặt
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setMode('OPEN_PLAY');
              setRotationMode('SHARED_POOL');
            }}
            className={`min-h-[52px] px-3.5 rounded-xl border text-left transition ${
              mode === 'OPEN_PLAY'
                ? 'border-accent bg-accent text-accent-ink'
                : 'border-subtle text-primary hover:bg-elevated'
            }`}
          >
            <div className="flex items-center gap-1.5 text-sm font-medium">
              <Label className="w-4 h-4" />
              <span>Xé vé</span>
            </div>
            <p className={`text-[11px] mt-0.5 ${mode === 'OPEN_PLAY' ? 'opacity-80' : 'text-secondary'}`}>
              Khách vãng lai ra vào
            </p>
          </button>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1.5">Kiểu điều phối sân</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setRotationMode('SHARED_POOL')}
              className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium transition ${
                rotationMode === 'SHARED_POOL'
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-subtle text-primary hover:bg-elevated'
              }`}
            >
              Xoay tua chung
            </button>
            <button
              type="button"
              onClick={() => setRotationMode('PER_COURT')}
              className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium transition ${
                rotationMode === 'PER_COURT'
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-subtle text-primary hover:bg-elevated'
              }`}
            >
              Chia theo sân
            </button>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1.5">Thể thức điểm</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTargetScore(11)}
              className={`min-h-[54px] px-3.5 py-2 rounded-xl border text-left transition ${
                targetScore === 11
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-subtle text-primary hover:bg-elevated'
              }`}
            >
              <div className="text-sm font-semibold">Chạm 11 điểm</div>
              <p className={`text-[11px] mt-0.5 ${targetScore === 11 ? 'opacity-85' : 'text-secondary'}`}>
                ~18p/trận (có nghỉ uống nước)
              </p>
            </button>
            <button
              type="button"
              onClick={() => setTargetScore(15)}
              className={`min-h-[54px] px-3.5 py-2 rounded-xl border text-left transition ${
                targetScore === 15
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-subtle text-primary hover:bg-elevated'
              }`}
            >
              <div className="text-sm font-semibold">Chạm 15 điểm</div>
              <p className={`text-[11px] mt-0.5 ${targetScore === 15 ? 'opacity-85' : 'text-secondary'}`}>
                ~22p/trận (có nghỉ uống nước)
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
            <label className="block text-sm font-medium mb-1">
              Tỉ lệ Cân / Kéo:{' '}
              <span className="text-accent font-medium tabular-nums">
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
              className="w-full mt-2"
            />
          </div>
        </div>
      </div>

      {/* Courts */}
      <div className="ps-card p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">
            Danh sách sân ({courtNames.length} sân · tối đa {hardMax} người)
          </span>
          <button
            type="button"
            onClick={addCourt}
            className="min-h-[40px] px-3 rounded-lg border border-subtle text-xs font-medium flex items-center gap-1 hover:bg-elevated shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> Thêm sân
          </button>
        </div>
        <div className="space-y-2.5">
          {courtNames.map((cName, idx) => {
            const isOpen = courtInitialActive[idx] ?? true;
            return (
              <div key={idx} className="p-3 rounded-xl ps-subtle space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={cName}
                    onChange={(e) => {
                      const copy = [...courtNames];
                      copy[idx] = e.target.value;
                      setCourtNames(copy);
                    }}
                    className="ps-input flex-1 !min-h-[42px]"
                  />
                  <button
                    type="button"
                    onClick={() => toggleCourtInitialActive(idx)}
                    className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold shrink-0 transition ${
                      isOpen
                        ? 'bg-status-available-bg text-status-available border-status-available/30'
                        : 'bg-card text-secondary border-subtle hover:text-primary'
                    }`}
                  >
                    {isOpen ? 'Mở từ đầu' : 'Mở sau'}
                  </button>
                  {courtNames.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeCourt(idx)}
                      aria-label="Xóa sân"
                      className="min-h-[42px] min-w-[38px] px-1.5 text-muted hover:text-status-danger flex items-center justify-center rounded-xl hover:bg-status-danger-bg/40 transition"
                    >
                      <Xmark className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="space-y-1 text-xs">
                  <span className="text-secondary block">Giờ sân (từ – đến)</span>
                  <div className="grid grid-cols-[1fr,auto,1fr] items-center gap-2">
                    <input
                      type="time"
                      value={courtOpenTimes[idx] ?? startTimeStr}
                      onChange={(e) => handleCourtOpenTimeChange(idx, e.target.value)}
                      aria-label={`Giờ mở ${cName}`}
                      className="ps-input w-full min-w-0 !min-h-[42px] !px-2.5 tabular-nums"
                    />
                    <span className="text-muted">–</span>
                    <input
                      type="time"
                      value={courtCloseTimes[idx] ?? addHoursToHHMM(startTimeStr, durationHours)}
                      onChange={(e) =>
                        setCourtCloseTimes((prev) =>
                          prev.map((t, i) => (i === idx ? e.target.value : t))
                        )
                      }
                      aria-label={`Giờ đóng ${cName}`}
                      className="ps-input w-full min-w-0 !min-h-[42px] !px-2.5 tabular-nums"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-[11px] text-secondary">
          Đặt giờ riêng cho từng sân (VD: Sân 2 từ 08:00 – 10:00 sẽ tự chuyển sang &quot;Mở sau&quot;).
        </p>
      </div>

      {/* Attendance */}
      <div className="ps-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">
            Người tham gia ({selectedIds.size}/{hardMax} người)
          </span>
          <div className="flex gap-2 text-xs">
            <button
              type="button"
              onClick={() => setSelectedIds(new Set(players.slice(0, hardMax).map((p) => p.id)))}
              className="text-accent font-medium hover:underline"
            >
              Chọn tối đa ({Math.min(players.length, hardMax)})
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

        {isOverRecommended && (
          <div className="p-3 rounded-xl bg-status-playing-bg border border-status-playing/30 flex items-start gap-2 text-xs text-status-playing">
            <WarningTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Đang chọn {selectedIds.size}/{courtNames.length} sân (khuyên dùng ≤ {recommendedMax}, tối đa {hardMax}).
            </span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            placeholder="Thêm nhanh khách xé vé (Tên)"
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
              type="button"
              onClick={handleQuickAddGuest}
              className="ps-btn-primary flex-1 sm:flex-none !px-4 text-xs shrink-0 flex items-center justify-center gap-1"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm khách</span>
            </button>
          </div>
        </div>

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

                {rotationMode === 'PER_COURT' && checked && (
                  <select
                    value={courtAssign[p.id] ?? 0}
                    onChange={(e) =>
                      setCourtAssign({ ...courtAssign, [p.id]: parseInt(e.target.value, 10) })
                    }
                    className="min-h-[40px] px-2.5 rounded-xl border border-subtle text-xs bg-card shrink-0"
                  >
                    {courtNames.map((cn, idx) => (
                      <option key={idx} value={idx}>
                        {cn}
                      </option>
                    ))}
                  </select>
                )}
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
        disabled={submitting}
        className="w-full min-h-[52px] ps-btn-primary !rounded-2xl text-base"
      >
        {submitting ? 'Đang lưu thông tin...' : 'Lưu thông tin buổi'}
      </button>

      {showSelfCheck && (
        <SkillSelfCheckModal
          onApply={(val) => {
            setGuestRating(val.toFixed(2));
            setShowSelfCheck(false);
          }}
          onClose={() => setShowSelfCheck(false)}
        />
      )}
    </form>
  );
}
