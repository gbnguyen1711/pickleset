/**
 * Interactive 5-skill pickleball self-assessment radar chart and rating estimator.
 * Exported in two forms:
 * - `SkillRadarEvaluator`: used standalone in the "Đo trình" tab (`embedded = true`).
 * - `SkillSelfCheckModal`: bottom-sheet/dialog wrapper invoked from roster & quick-lobby forms to apply a rating.
 */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ControlSlider, Download, Xmark } from 'iconoir-react';
import { downloadSkillCardPng } from '../lib/canvasExport';

interface EvaluatorProps {
  onApply?: (recRating: number, estimatedDupr?: number) => void;
  onClose?: () => void;
  embedded?: boolean;
  enableDupr?: boolean;
}

// Five core pickleball skill pillars; each has 4 descriptive tier anchors mapped to the 1–10 internal scale.
const SKILLS = [
  {
    key: 'serve',
    short: 'Serve',
    label: 'Serve & Return (Giao & Trả Giao Bóng)',
    tiers: [
      'Hay rúc lưới hoặc ra ngoài, bóng trả ngắn dễ bị tấn công',
      'Vào sân ổn định ở lực vừa, đôi lúc trả sâu cuối sân',
      'Giao sâu có chủ đích, trả bóng sát baseline ghìm chân đối thủ',
      'Giao xoáy nặng & điểm rơi hiểm, ép đối thủ trả bóng bổng',
    ],
  },
  {
    key: 'drive',
    short: 'Drive',
    label: 'Drive (Đánh bóng lực mạnh)',
    tiers: [
      'Đánh mạnh là bay ra ngoài, trái tay gần như phải né',
      'Thuận tay có lực khá ổn, trái tay còn thiếu ổn định',
      'Drive cuộn topspin sát lưới cả hai tay, biết chọn thời điểm bắn',
      'Tốc độ cao, giấu hướng đánh, ép đối thủ bung bóng ngay nhịp đầu',
    ],
  },
  {
    key: 'dink',
    short: 'Dink',
    label: 'Dink (Đánh mềm khu vực Bếp)',
    tiers: [
      'Hay nảy bóng cao cho đối thủ đập, thiếu kiên nhẫn ở bếp',
      'Dink qua lại được vài nhịp nhưng bị ép góc là bổng bóng',
      'Chịu nhiệt bền 10+ chạm, biết điều bóng chéo sân & đổi nhịp',
      'Dink xoáy ép sát chân, gài bẫy buộc đối thủ phải nhấc bóng',
    ],
  },
  {
    key: 'drop',
    short: 'Drop',
    label: 'Drop (Thả bóng vào bếp)',
    tiers: [
      'Chưa biết drop, toàn đóng thẳng hoặc bấm bổng giữa sân',
      'Drop lúc được lúc không, gặp bóng sâu dễ rúc lưới',
      'Hạ bóng rơi gọn vào bếp ổn định để cả đội tràn lên lưới',
      'Drop mượt từ mọi tư thế khó, kết hợp giả drop để drive bất ngờ',
    ],
  },
  {
    key: 'reset',
    short: 'Reset',
    label: 'Reset & Block (Hãm lực phòng thủ)',
    tiers: [
      'Bị smash là phản xạ bật bóng bổng hoặc né bóng',
      'Đỡ được pha bắn vừa ở trên lưới, còn lúng túng ở vùng chuyển tiếp',
      'Mềm tay hãm bóng căng ở giữa sân rơi lại vào bếp an toàn',
      'Biến cú đập hết lực của đối thủ thành bóng chết ngay sát lưới',
    ],
  },
] as const;

function tierText(tiers: readonly string[], normalized10: number): string {
  if (normalized10 <= 3) return tiers[0];
  if (normalized10 <= 6) return tiers[1];
  if (normalized10 <= 8) return tiers[2];
  return tiers[3];
}

/**
 * Computes suggested REC rating, estimated DUPR band, and playstyle archetype from the 5 skill scores (1–10).
 * Soft-game skills (dink 22%, drop 22%, reset 20%) carry slightly higher weight than power skills
 * (serve 18%, drive 18%) to reflect how pickleball doubles ratings scale in practice.
 */
function evaluateProfile(scores10: Record<string, number>) {
  const weighted =
    scores10.serve * 0.18 +
    scores10.drive * 0.18 +
    scores10.dink * 0.22 +
    scores10.drop * 0.22 +
    scores10.reset * 0.2;

  // Map weighted 1–10 score onto the 2.00–5.25 REC scale, rounded to the nearest 0.05 step.
  const rawRec = 1.65 + weighted * 0.35;
  const recRating = Math.max(2.0, Math.min(5.25, Math.round(rawRec * 20) / 20));

  // Estimated DUPR range (+/- ~0.125 around the center) for players without an official DUPR yet.
  const duprCenter = Math.max(2.0, Math.min(5.4, 1.7 + weighted * 0.345));
  const duprMin = Math.max(2.0, Math.round((duprCenter - 0.12) * 100) / 100);
  const duprMax = Math.round((duprCenter + 0.13) * 100) / 100;

  // Heuristic playstyle badge based on which skill axis dominates the player's profile.
  let playstyleTitle = 'Tay vợt Toàn diện (All-Rounder)';
  let playstyleSubtitle = 'Công thủ cân bằng, dễ ghép hợp cạ với mọi đồng đội';

  if (scores10.drive >= scores10.drop + 2 && scores10.drive >= scores10.dink + 2) {
    playstyleTitle = 'Pháo thủ cuối sân (Banger)';
    playstyleSubtitle = 'Thích giải quyết bằng tốc độ và lực đánh áp đảo';
  } else if (scores10.dink >= 7 && scores10.drop >= 7 && scores10.dink > scores10.drive) {
    playstyleTitle = 'Bậc thầy nhà bếp (Kitchen Master)';
    playstyleSubtitle = 'Kiên nhẫn điều bóng mềm khiến đối thủ tự gãy';
  } else if (scores10.reset >= 7 && scores10.reset >= scores10.drive + 1) {
    playstyleTitle = 'Bức tường phòng thủ (Reset Wall)';
    playstyleSubtitle = 'Hóa giải bóng smash cực lì, càng đánh bền càng khó chịu';
  } else if (weighted < 3.6) {
    playstyleTitle = 'Tân binh đầy tiềm năng';
    playstyleSubtitle = 'Đang lên tay từng buổi, nắm nhịp sân rất nhanh';
  }

  return { recRating, duprCenter, duprMin, duprMax, playstyleTitle, playstyleSubtitle };
}

export function SkillRadarEvaluator({
  onApply,
  onClose,
  embedded = false,
  enableDupr = true,
}: EvaluatorProps) {
  const [rawEvalMode, setEvalMode] = useState<'REC' | 'DUPR'>('REC');
  const evalMode = enableDupr ? rawEvalMode : 'REC';
  const [playerName, setPlayerName] = useState('');
  // Internally store all 5 sliders on a 1–10 integer scale so switching between REC (0.5–5) and DUPR (1–10) is lossless.
  const [scores10, setScores10] = useState<Record<string, number>>({
    serve: 6,
    drive: 6,
    dink: 5,
    drop: 4,
    reset: 4,
  });

  const maxScale = evalMode === 'REC' ? 5 : 10;
  const profile = evaluateProfile(scores10);

  const cx = 110;
  const cy = 114;
  const maxR = 74;
  const n = SKILLS.length;

  // Compute SVG pentagon radar vertices starting at 12 o'clock (-π/2) going clockwise.
  const polygonPoints = SKILLS.map((s, i) => {
    const r = (scores10[s.key] / 10) * maxR;
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return `${(cx + r * Math.cos(angle)).toFixed(1)},${(cy + r * Math.sin(angle)).toFixed(1)}`;
  }).join(' ');

  function displayScore(val10: number): number {
    return evalMode === 'REC' ? val10 / 2 : val10;
  }

  function handleExportPng() {
    downloadSkillCardPng({
      playerName: playerName.trim() || 'Tay vợt Pickleball',
      mode: evalMode,
      maxScale,
      recRating: profile.recRating,
      duprMin: profile.duprMin,
      duprMax: profile.duprMax,
      playstyleTitle: profile.playstyleTitle,
      playstyleSubtitle: profile.playstyleSubtitle,
      skills: SKILLS.map((s) => ({ label: s.short, score: displayScore(scores10[s.key]) })),
    });
  }

  return (
    <div className={embedded ? 'ps-card p-5 sm:p-6 space-y-5' : ''}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-accent-soft border border-accent-border text-accent text-[11px] font-medium mb-1.5">
            <ControlSlider className="w-3.5 h-3.5" />
            <span>
              {evalMode === 'REC' ? 'Đo trình Phong trào (Thang 5)' : 'Đo DUPR ước lượng (Thang 10)'}
            </span>
          </div>
          <h3 className="text-base sm:text-lg font-semibold">
            Bạn thực sự mấy chấm trên sân Pickleball?
          </h3>
          <p className="text-xs text-secondary mt-0.5">
            {evalMode === 'REC'
              ? 'Chấm 5 kỹ thuật theo thang 5 để xác định trình Phong trào chuẩn'
              : 'Chấm 5 kỹ thuật theo thang 10 để ước lượng khung điểm DUPR'}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-secondary hover:bg-elevated active:scale-95 transition shrink-0"
          >
            <Xmark className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Mode Switcher (hidden when DUPR rating feature flag is disabled by Admin) */}
      {enableDupr && (
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-elevated border border-subtle">
          <button
            type="button"
            onClick={() => setEvalMode('REC')}
            className={`min-h-[40px] rounded-lg text-xs sm:text-sm font-medium transition ${
              evalMode === 'REC' ? 'bg-accent text-accent-ink' : 'text-secondary hover:text-primary'
            }`}
          >
            Phong trào (Thang 5)
          </button>
          <button
            type="button"
            onClick={() => setEvalMode('DUPR')}
            className={`min-h-[40px] rounded-lg text-xs sm:text-sm font-medium transition ${
              evalMode === 'DUPR' ? 'bg-accent text-accent-ink' : 'text-secondary hover:text-primary'
            }`}
          >
            DUPR ước lượng (Thang 10)
          </button>
        </div>
      )}

      {/* Live Result + Radar Card */}
      <div className="grid grid-cols-1 sm:grid-cols-[205px,1fr] gap-4 items-center p-4 rounded-2xl ps-subtle">
        <div className="mx-auto">
          <svg viewBox="0 0 220 220" className="w-48 h-48">
            {[2, 4, 6, 8, 10].map((ring) => {
              const r = (ring / 10) * maxR;
              const pts = SKILLS.map((_, i) => {
                const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
                return `${(cx + r * Math.cos(angle)).toFixed(1)},${(cy + r * Math.sin(angle)).toFixed(1)}`;
              }).join(' ');
              return (
                <polygon
                  key={ring}
                  points={pts}
                  fill="none"
                  stroke="var(--border-strong)"
                  strokeWidth="1"
                />
              );
            })}
            {SKILLS.map((s, i) => {
              const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
              const lx = cx + (maxR + 22) * Math.cos(angle);
              const ly = cy + (maxR + 18) * Math.sin(angle);
              return (
                <g key={s.key}>
                  <line
                    x1={cx}
                    y1={cy}
                    x2={cx + maxR * Math.cos(angle)}
                    y2={cy + maxR * Math.sin(angle)}
                    stroke="var(--border-strong)"
                    strokeWidth="1"
                  />
                  <text
                    x={lx}
                    y={ly}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="var(--text-secondary)"
                    className="text-[10px] font-medium"
                  >
                    {s.short}
                  </text>
                </g>
              );
            })}
            <polygon
              points={polygonPoints}
              fill="var(--accent-soft-bg)"
              stroke="var(--accent-primary)"
              strokeWidth="2"
              className="transition-all duration-150"
            />
          </svg>
        </div>

        <div className="space-y-2.5">
          {evalMode === 'REC' ? (
            <div className="p-3.5 rounded-xl bg-card border border-subtle border-l-[3px] border-l-accent">
              <p className="text-[11px] uppercase tracking-wider text-secondary">
                Trình Phong trào gợi ý
              </p>
              <p className="text-3xl font-semibold text-accent tabular-nums mt-0.5">
                {profile.recRating.toFixed(2)}
              </p>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-card border border-subtle border-l-[3px] border-l-status-playing">
              <p className="text-[11px] uppercase tracking-wider text-secondary">
                Khung DUPR ước lượng*
              </p>
              <p className="text-2xl font-semibold text-status-playing tabular-nums mt-0.5">
                ~{profile.duprMin.toFixed(2)} – {profile.duprMax.toFixed(2)}
              </p>
              <p className="text-xs text-secondary tabular-nums mt-0.5">
                Tương đương Phong trào: {profile.recRating.toFixed(2)}
              </p>
            </div>
          )}

          <div className="p-3 rounded-xl bg-accent-soft border border-accent-border">
            <p className="text-xs font-medium text-accent">{profile.playstyleTitle}</p>
            <p className="text-xs text-secondary mt-0.5">{profile.playstyleSubtitle}</p>
          </div>
        </div>
      </div>

      {/* 5 Sliders */}
      <div className="space-y-3.5">
        {SKILLS.map((s) => {
          const valDisplay = displayScore(scores10[s.key]);
          return (
            <div key={s.key} className="space-y-1">
              <div className="flex justify-between items-center text-sm">
                <span className="font-medium">{s.label}</span>
                <span className="font-medium text-accent tabular-nums">
                  {evalMode === 'REC' ? `${valDisplay.toFixed(1)}/5` : `${valDisplay}/10`}
                </span>
              </div>
              <input
                type="range"
                min={evalMode === 'REC' ? 0.5 : 1}
                max={maxScale}
                step={evalMode === 'REC' ? 0.5 : 1}
                value={valDisplay}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  setScores10({ ...scores10, [s.key]: evalMode === 'REC' ? Math.round(v * 2) : v });
                }}
                style={{ accentColor: 'var(--accent-primary)' }}
                className="w-full h-2 bg-elevated rounded-lg cursor-pointer"
              />
              <p className="text-xs text-secondary">{tierText(s.tiers, scores10[s.key])}</p>
            </div>
          );
        })}
      </div>

      {/* Footer */}
      <div className="pt-3 border-t border-subtle space-y-2.5">
        {embedded && (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              placeholder="Nhập tên bạn để tải thẻ ảnh khoe nhóm Zalo"
              className="ps-input w-full sm:flex-1"
            />
            <button
              type="button"
              onClick={handleExportPng}
              className="ps-btn-primary w-full sm:w-auto flex items-center justify-center gap-1.5 shrink-0"
            >
              <Download className="w-4 h-4" />
              <span>Tải thẻ ảnh</span>
            </button>
          </div>
        )}

        {onApply && (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleExportPng}
              className="ps-btn-secondary flex items-center gap-1.5 text-xs"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Tải ảnh</span>
            </button>
            <button
              type="button"
              onClick={() => onApply(profile.recRating, Math.round(profile.duprCenter * 1000) / 1000)}
              className="ps-btn-primary flex-1 flex items-center justify-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              <span>Áp dụng trình {profile.recRating.toFixed(2)}</span>
            </button>
          </div>
        )}

        {evalMode === 'DUPR' && (
          <p className="text-[11px] text-muted">
            *DUPR ước lượng chỉ mang tính đối chiếu kỹ năng tương đương trước khi đánh trận ghi nhận trên DUPR
          </p>
        )}
      </div>
    </div>
  );
}

interface ModalProps {
  onApply: (recRating: number, estimatedDupr?: number) => void;
  onClose: () => void;
}

/** Modal wrapper around `SkillRadarEvaluator` used when estimating a player's rating inline. */
export function SkillSelfCheckModal({ onApply, onClose }: ModalProps) {
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
      <div className="animate-modal-pop w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-card p-5 modal-safe-bottom sm:pb-5 border-t sm:border border-subtle max-h-[92vh] overflow-y-auto">
        <div className="w-10 h-1 rounded-full bg-border-strong mx-auto -mt-1 mb-2 sm:hidden" />
        <SkillRadarEvaluator onApply={onApply} onClose={onClose} />
      </div>
    </div>,
    document.body
  );
}
