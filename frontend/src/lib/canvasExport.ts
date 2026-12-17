/**
 * Client-side HTML5 Canvas PNG generators for sharing PickleSet results on Zalo/social apps.
 * Reads live CSS custom properties from `document.documentElement` so exported images
 * automatically match whichever theme (Light, Dark, Coral, Ocean, Sand) the user has active.
 */
import { formatDateDDMMYYYY, formatTimeHHMM, type SessionDetail } from '../types';

export interface SkillCardExportData {
  playerName: string;
  mode: 'REC' | 'DUPR';
  maxScale: number;
  recRating: number;
  duprMin: number;
  duprMax: number;
  playstyleTitle: string;
  playstyleSubtitle: string;
  skills: { label: string; score: number }[];
}

/** Snapshots the active theme's CSS variables from `:root` for 2D canvas drawing. */
function readThemePalette() {
  const s = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
  return {
    bgMain: v('--bg-main', '#121214'),
    bgCard: v('--bg-card', '#1A1A1E'),
    bgElevated: v('--bg-elevated', '#232329'),
    border: v('--border-subtle', '#2A2A32'),
    textPrimary: v('--text-primary', '#F4F4F6'),
    textSecondary: v('--text-secondary', '#9A9AA6'),
    accent: v('--accent-primary', '#3ECF8E'),
    accentSoft: v('--accent-soft-bg', 'rgba(62, 207, 142, 0.12)'),
    playing: v('--status-playing', '#E5A93C'),
    available: v('--status-available', '#3ECF8E'),
    danger: v('--status-danger', '#E56B6F'),
  };
}

/** Renders and downloads a 1080×1180 PNG skill radar card for a player's self-check result. */
export function downloadSkillCardPng(data: SkillCardExportData) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1180;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const p = readThemePalette();

  ctx.fillStyle = p.bgMain;
  ctx.fillRect(0, 0, 1080, 1180);

  ctx.fillStyle = p.textSecondary;
  ctx.font = '600 22px "Be Vietnam Pro", sans-serif';
  ctx.fillText(
    data.mode === 'REC' ? 'PICKLESET' : 'PICKLESET   DUPR',
    72,
    82
  );

  ctx.fillStyle = p.textPrimary;
  ctx.font = '600 54px "Be Vietnam Pro", sans-serif';
  ctx.fillText(data.playerName || 'Tay vợt Pickleball', 72, 158);

  ctx.fillStyle = p.bgCard;
  roundRect(ctx, 72, 192, 936, 94, 18);
  ctx.fill();
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = p.textPrimary;
  ctx.font = '600 25px "Be Vietnam Pro", sans-serif';
  ctx.fillText(data.playstyleTitle, 100, 232);
  ctx.fillStyle = p.textSecondary;
  ctx.font = '400 20px "Be Vietnam Pro", sans-serif';
  ctx.fillText(data.playstyleSubtitle, 100, 266);

  if (data.mode === 'REC') {
    ctx.fillStyle = p.bgCard;
    roundRect(ctx, 72, 314, 936, 174, 22);
    ctx.fill();
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = p.textSecondary;
    ctx.font = '500 22px "Be Vietnam Pro", sans-serif';
    ctx.fillText('TRÌNH PHONG TRÀO', 108, 366);
    ctx.fillStyle = p.accent;
    ctx.font = '600 78px "Be Vietnam Pro", sans-serif';
    ctx.fillText(data.recRating.toFixed(2), 108, 456);
  } else {
    ctx.fillStyle = p.bgCard;
    roundRect(ctx, 72, 314, 450, 174, 22);
    ctx.fill();
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = p.textSecondary;
    ctx.font = '500 22px "Be Vietnam Pro", sans-serif';
    ctx.fillText('DUPR ƯỚC LƯỢNG', 108, 366);
    ctx.fillStyle = p.playing;
    ctx.font = '600 54px "Be Vietnam Pro", sans-serif';
    ctx.fillText(`~${data.duprMin.toFixed(2)} - ${data.duprMax.toFixed(2)}`, 108, 450);

    ctx.fillStyle = p.bgCard;
    roundRect(ctx, 558, 314, 450, 174, 22);
    ctx.fill();
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = p.textSecondary;
    ctx.font = '500 22px "Be Vietnam Pro", sans-serif';
    ctx.fillText('TRÌNH PHONG TRÀO', 594, 366);
    ctx.fillStyle = p.accent;
    ctx.font = '600 70px "Be Vietnam Pro", sans-serif';
    ctx.fillText(data.recRating.toFixed(2), 594, 454);
  }

  const cx = 290;
  const cy = 805;
  const maxR = 160;
  const n = data.skills.length;

  for (let step = 1; step <= 5; step++) {
    const r = (step / 5) * maxR;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const x = cx + r * Math.cos(angle);
      const y = cy + r * Math.sin(angle);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Spokes + English skill vertex labels around the pentagon (Serve, Drive, Dink, Drop, Reset)
  ctx.save();
  ctx.font = '600 21px "Be Vietnam Pro", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  data.skills.forEach((s, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + maxR * Math.cos(angle), cy + maxR * Math.sin(angle));
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const lx = cx + (maxR + 36) * Math.cos(angle);
    const ly = cy + (maxR + 30) * Math.sin(angle);
    ctx.fillStyle = p.textSecondary;
    ctx.fillText(s.label, lx, ly);
  });
  ctx.restore();

  ctx.beginPath();
  data.skills.forEach((s, i) => {
    const r = (s.score / data.maxScale) * maxR;
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.fillStyle = p.accentSoft;
  ctx.fill();
  ctx.strokeStyle = p.accent;
  ctx.lineWidth = 3;
  ctx.stroke();

  let barY = 585;
  for (const s of data.skills) {
    ctx.fillStyle = p.textPrimary;
    ctx.font = '500 26px "Be Vietnam Pro", sans-serif';
    ctx.fillText(s.label, 560, barY);
    ctx.fillStyle = p.accent;
    ctx.fillText(`${s.score}/${data.maxScale}`, 915, barY);

    ctx.fillStyle = p.bgElevated;
    roundRect(ctx, 560, barY + 16, 448, 22, 11);
    ctx.fill();

    ctx.fillStyle = p.accent;
    roundRect(ctx, 560, barY + 16, Math.max(22, (s.score / data.maxScale) * 448), 22, 11);
    ctx.fill();
    barY += 105;
  }

  ctx.fillStyle = p.textSecondary;
  ctx.font = '500 22px "Be Vietnam Pro", sans-serif';
  ctx.fillText('Tạo bởi PickleSet', 72, 1132);

  triggerDownload(canvas, `pickleset-trinh-${(data.playerName || 'vdv').replace(/\s+/g, '-')}.png`);
}

/**
 * Renders and downloads a 1080×1350 PNG end-of-session leaderboard summary card.
 * Highlights MVP(s) at the top and displays up to the top 12 players to fit cleanly on one mobile screen.
 */
export function downloadSessionSummaryPng(detail: SessionDetail) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const p = readThemePalette();

  ctx.fillStyle = p.bgMain;
  ctx.fillRect(0, 0, 1080, 1350);

  ctx.fillStyle = p.textSecondary;
  ctx.font = '600 22px "Be Vietnam Pro", sans-serif';
  ctx.fillText(detail.clubName.toUpperCase(), 72, 82);

  ctx.fillStyle = p.textPrimary;
  ctx.font = '600 48px "Be Vietnam Pro", sans-serif';
  ctx.fillText(detail.session.title, 72, 152);

  const dateStr = formatDateDDMMYYYY(detail.session.createdAt);
  const timeStr = formatTimeHHMM(detail.session.createdAt);
  ctx.fillStyle = p.textSecondary;
  ctx.font = '400 24px "Be Vietnam Pro", sans-serif';
  ctx.fillText(
    `${dateStr} · ${timeStr} · ${detail.participants.length} VĐV · ${detail.stats.completedMatches} trận hoàn thành`,
    72,
    200
  );

  const mvps = detail.stats.leaderboard.filter((r) => r.mvp);
  if (mvps.length > 0) {
    ctx.fillStyle = p.bgElevated;
    roundRect(ctx, 72, 238, 936, 98, 18);
    ctx.fill();
    ctx.fillStyle = p.playing;
    ctx.font = '600 30px "Be Vietnam Pro", sans-serif';
    ctx.fillText(`MVP HÔM NAY: ${mvps.map((m) => m.name).join(', ')}`, 104, 298);
  }

  let y = mvps.length > 0 ? 396 : 280;
  ctx.fillStyle = p.textSecondary;
  ctx.font = '500 22px "Be Vietnam Pro", sans-serif';
  ctx.fillText('VĐV', 88, y);
  ctx.fillText('SỐ TRẬN', 560, y);
  ctx.fillText('THẮNG / TỈ LỆ', 710, y);
  ctx.fillText('HIỆU SỐ', 910, y);
  y += 28;

  const participantById = new Map(detail.participants.map((pt) => [pt.playerId, pt]));
  const topRows = detail.stats.leaderboard.slice(0, 12);
  topRows.forEach((row, idx) => {
    ctx.fillStyle = idx % 2 === 0 ? p.bgCard : p.bgElevated;
    roundRect(ctx, 72, y, 936, 68, 14);
    ctx.fill();

    ctx.fillStyle = row.mvp ? p.playing : p.textPrimary;
    ctx.font = '500 26px "Be Vietnam Pro", sans-serif';
    const nameLabel = `${idx + 1}. ${row.name}`;
    ctx.fillText(nameLabel, 96, y + 43);

    if (row.late) {
      const nameW = ctx.measureText(nameLabel).width;
      const badgeX = Math.min(430, 96 + nameW + 14);
      const badgeText = 'ĐẾN MUỘN';
      ctx.font = '600 16px "Be Vietnam Pro", sans-serif';
      const badgeW = ctx.measureText(badgeText).width + 20;
      ctx.fillStyle = p.bgMain;
      roundRect(ctx, badgeX, y + 20, badgeW, 28, 7);
      ctx.fill();
      ctx.strokeStyle = p.playing;
      ctx.lineWidth = 1.5;
      roundRect(ctx, badgeX, y + 20, badgeW, 28, 7);
      ctx.stroke();
      ctx.fillStyle = p.playing;
      ctx.fillText(badgeText, badgeX + 10, y + 40);
    }

    const offset = participantById.get(row.playerId)?.fairnessOffset ?? 0;
    const matchCountLabel =
      offset > 0 ? `${row.matchesPlayed}/${row.matchesPlayed + offset} trận` : `${row.matchesPlayed} trận`;
    ctx.fillStyle = p.textPrimary;
    ctx.font = '500 25px "Be Vietnam Pro", sans-serif';
    ctx.fillText(matchCountLabel, 555, y + 43);

    ctx.fillStyle = p.available;
    ctx.fillText(
      row.scoredMatches > 0 ? `${row.wins}/${row.scoredMatches} (${row.winRate}%)` : '—',
      710,
      y + 43
    );

    ctx.fillStyle = row.pointDiff >= 0 ? p.available : p.danger;
    ctx.fillText(
      row.scoredMatches > 0 ? `${row.pointDiff >= 0 ? '+' : ''}${row.pointDiff}` : '—',
      920,
      y + 43
    );
    y += 76;
  });

  ctx.fillStyle = p.textSecondary;
  ctx.font = '500 22px "Be Vietnam Pro", sans-serif';
  ctx.fillText('Tạo bởi PickleSet — Ghép cặp Pickleball cân kèo', 72, 1304);

  triggerDownload(canvas, `pickleset-tong-ket-${dateStr.replace(/\//g, '-')}.png`);
}

/** Traces a rounded-rectangle path without relying on newer `ctx.roundRect` browser support. */
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Converts the canvas to a PNG data URL and triggers a synthetic `<a download>` click. */
function triggerDownload(canvas: HTMLCanvasElement, filename: string) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
