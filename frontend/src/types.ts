/**
 * Shared TypeScript domain models, union types, and display formatters for PickleSet.
 * Mirrors the Spring Boot backend DTOs for authentication, clubs, players, live sessions,
 * matches, and leaderboard statistics.
 */
export type ClubRole = 'HOST' | 'CO_HOST';
export type SystemRole = 'USER' | 'SUPPORT' | 'MODERATOR' | 'SUPER_ADMIN';
export type UserStatus = 'ACTIVE' | 'SUSPENDED';
export type PlanTier = 'FREE' | 'PRO' | 'ENTERPRISE';
export type Gender = 'MALE' | 'FEMALE' | 'UNSPECIFIED';
/** CLUB uses the saved club roster; OPEN_PLAY allows walk-in guests and ticket tracking. */
export type SessionMode = 'CLUB' | 'OPEN_PLAY';
/** SHARED_POOL rotates all ready players across all courts; PER_COURT locks players to their assigned court. */
export type CourtRotationMode = 'SHARED_POOL' | 'PER_COURT';
export type SessionStatus = 'DRAFT' | 'LIVE' | 'ENDED';
export type PlayerSessionStatus = 'ABSENT' | 'READY' | 'PLAYING' | 'RESTING' | 'LEFT';
/** BALANCED pairs similar skill levels; MENTOR_MIX intentionally blends stronger and newer players. */
export type MatchType = 'BALANCED' | 'MENTOR_MIX';
export type ScoreStatus = 'PENDING' | 'UPDATED';
export type MatchStatus = 'QUEUED' | 'PLAYING' | 'COMPLETED';
/** Controls whether player ratings display the 2-decimal recreational (REC) or 3-decimal DUPR scale. */
export type RatingDisplayMode = 'REC' | 'DUPR';

export interface AuthResponse {
  token: string | null;
  userId: number;
  email: string;
  displayName: string;
  systemRole: SystemRole;
  maxClubs: number;
  planTier: PlanTier;
}

export interface Club {
  id: number;
  name: string;
  publicSlug: string;
  myRole: ClubRole;
}

export interface ClubAdmin {
  userId: number;
  email: string;
  displayName: string;
  role: ClubRole;
}

export interface Player {
  id: number;
  clubId: number;
  name: string;
  gender: Gender;
  recRating: number;
  duprRating: number | null;
  guest: boolean;
  notes: string | null;
}

export interface SessionSummary {
  id: number;
  clubId: number;
  title: string;
  mode: SessionMode;
  courtRotationMode: CourtRotationMode;
  durationMinutes: number;
  targetScore?: number;
  minutesPerMatch?: number;
  maxPlayersPerCourt: number;
  balancedRatio: number;
  publicCode: string;
  status: SessionStatus;
  scheduledStartAt?: string | null;
  createdAt: string;
}

export interface CourtView {
  id: number;
  name: string;
  displayOrder: number;
  active?: boolean;
  closingAfterMatch?: boolean;
  scheduledOpenTime?: string | null;
  scheduledCloseTime?: string | null;
}

export interface ParticipantView {
  playerId: number;
  name: string;
  gender: Gender;
  recRating: number | null;
  duprRating: number | null;
  guest: boolean;
  assignedCourtId: number | null;
  status: PlayerSessionStatus;
  ticketPaid: boolean;
  matchesPlayed: number;
  fairnessOffset?: number;
  lastPlayedAt: string | null;
  checkedInAt?: string | null;
  checkedOutAt?: string | null;
  late?: boolean;
  leftEarly?: boolean;
}

export interface PlayerSlot {
  id: number;
  name: string;
  recRating: number | null;
  duprRating: number | null;
}

export interface MatchView {
  id: number;
  courtId: number;
  courtName: string;
  roundOrder: number;
  matchType: MatchType;
  teamAP1: PlayerSlot;
  teamAP2: PlayerSlot;
  teamBP1: PlayerSlot;
  teamBP2: PlayerSlot;
  scoreA: number | null;
  scoreB: number | null;
  scoreStatus: ScoreStatus;
  status: MatchStatus;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface PlayerStatView {
  playerId: number;
  name: string;
  recRating: number | null;
  matchesPlayed: number;
  scoredMatches: number;
  wins: number;
  losses: number;
  winRate: number;
  pointDiff: number;
  mvp: boolean;
  late?: boolean;
  leftEarly?: boolean;
}

export interface SessionStatsView {
  totalMatches: number;
  completedMatches: number;
  scoredMatches: number;
  pendingScoreMatches: number;
  leaderboard: PlayerStatView[];
}

export interface SessionDetail {
  session: SessionSummary;
  clubName: string;
  courts: CourtView[];
  participants: ParticipantView[];
  matches: MatchView[];
  stats: SessionStatsView;
}

/** Formats a player's rating according to the active display mode (DUPR uses 3 decimals, REC uses 2). */
export function formatRating(
  recRating: number | null | undefined,
  duprRating: number | null | undefined,
  mode: RatingDisplayMode
): string {
  if (mode === 'DUPR') {
    return duprRating != null ? duprRating.toFixed(3) : '—';
  }
  return recRating != null ? recRating.toFixed(2) : '—';
}

export const VIETNAM_TIME_ZONE = 'Asia/Ho_Chi_Minh';

function getVietnamDateParts(d: Date): {
  day: string;
  month: string;
  year: string;
  hour: string;
  minute: string;
} {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: VIETNAM_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour ?? '00';
  return {
    day: map.day ?? '01',
    month: map.month ?? '01',
    year: map.year ?? '2026',
    hour,
    minute: map.minute ?? '00',
  };
}

/** Returns the current real-time date/time in Vietnam (`Asia/Ho_Chi_Minh`) for inputs & live clocks. */
export function getVietnamNowParts(nowMs: number = Date.now()): {
  dateInput: string;
  timeInput: string;
  dateLabel: string;
  timeLabel: string;
  dateTimeLabel: string;
} {
  const p = getVietnamDateParts(new Date(nowMs));
  return {
    dateInput: `${p.year}-${p.month}-${p.day}`,
    timeInput: `${p.hour}:${p.minute}`,
    dateLabel: `${p.day}/${p.month}/${p.year}`,
    timeLabel: `${p.hour}:${p.minute}`,
    dateTimeLabel: `${p.day}/${p.month}/${p.year} · ${p.hour}:${p.minute}`,
  };
}

/** Formats an ISO timestamp as Vietnamese `DD/MM/YYYY` in `Asia/Ho_Chi_Minh`. */
export function formatDateDDMMYYYY(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = getVietnamDateParts(d);
  return `${p.day}/${p.month}/${p.year}`;
}

/** Formats an ISO timestamp as 24-hour `HH:MM` in `Asia/Ho_Chi_Minh`. */
export function formatTimeHHMM(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = getVietnamDateParts(d);
  return `${p.hour}:${p.minute}`;
}

/** Combines date and time into `DD/MM/YYYY · HH:MM` in `Asia/Ho_Chi_Minh`. */
export function formatSessionDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = getVietnamDateParts(d);
  return `${p.day}/${p.month}/${p.year} · ${p.hour}:${p.minute}`;
}

function formatDurationCompact(totalMinutes: number): string {
  const mins = Math.max(1, Math.round(totalMinutes));
  if (mins < 60) return `${mins}p`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}g ${m}p` : `${h}g`;
}

/**
 * Compares a player's check-in timestamp against the session's scheduled Vietnam start date/time.
 * Strictly > 20 minutes after start is LATE; before start (> 1 min early) is EARLY; otherwise ON_TIME.
 */
export function describeArrivalOffset(
  scheduledIso: string | null | undefined,
  checkedInIso: string | null | undefined
): { kind: 'EARLY' | 'ON_TIME' | 'LATE'; label: string } | null {
  if (!scheduledIso || !checkedInIso) return null;
  const scheduledMs = new Date(scheduledIso).getTime();
  const checkedInMs = new Date(checkedInIso).getTime();
  if (Number.isNaN(scheduledMs) || Number.isNaN(checkedInMs)) return null;
  const diffSec = Math.round((checkedInMs - scheduledMs) / 1000);
  if (diffSec > 20 * 60) {
    return { kind: 'LATE', label: `Muộn ${formatDurationCompact(diffSec / 60)}` };
  }
  if (diffSec < -60) {
    return { kind: 'EARLY', label: `Sớm ${formatDurationCompact(Math.abs(diffSec) / 60)}` };
  }
  return { kind: 'ON_TIME', label: 'Đúng giờ' };
}

/** Compares current real-time Vietnam clock against the session's scheduled date/time. */
export function describeStartComparison(
  scheduledIso: string | null | undefined,
  nowMs: number
): { isPast: boolean; label: string } | null {
  if (!scheduledIso) return null;
  const scheduledMs = new Date(scheduledIso).getTime();
  if (Number.isNaN(scheduledMs)) return null;
  const diffSec = Math.round((nowMs - scheduledMs) / 1000);
  if (diffSec < -60) {
    return {
      isPast: false,
      label: `Còn ${formatDurationCompact(Math.abs(diffSec) / 60)}`,
    };
  }
  if (diffSec <= 60) {
    return { isPast: false, label: 'Đúng giờ đánh' };
  }
  return {
    isPast: true,
    label: `Quá giờ ${formatDurationCompact(diffSec / 60)}`,
  };
}

// --- Admin Portal DTOs (matching backend AdminDtos.java) ---

export interface PageResponse<T> {
  items: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export interface DailyGrowthPoint {
  date: string;
  newUsers: number;
  newSessions: number;
}

export interface SystemHealthView {
  databaseStatus: string;
  uptimeSeconds: number;
  memoryUsedMb: number;
  memoryMaxMb: number;
}

export interface AdminOverviewResponse {
  totalUsers: number;
  newUsersLast7Days: number;
  totalClubs: number;
  totalSessions: number;
  completedMatches: number;
  liveSessions: number;
  growth14Days: DailyGrowthPoint[];
  health: SystemHealthView;
}

export interface AdminUserSummary {
  id: number;
  email: string;
  displayName: string;
  systemRole: SystemRole;
  status: UserStatus;
  suspendedReason: string | null;
  suspendedAt: string | null;
  maxClubs: number;
  planTier: PlanTier;
  hostedClubCount: number;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface UserClubMembershipView {
  clubId: number;
  clubName: string;
  publicSlug: string;
  role: ClubRole;
}

export interface AdminUserDetailResponse {
  user: AdminUserSummary;
  clubs: UserClubMembershipView[];
}

export interface AdminClubSummary {
  id: number;
  name: string;
  publicSlug: string;
  ownerId: number;
  ownerEmail: string;
  ownerName: string;
  playerCount: number;
  sessionCount: number;
  hasLiveSession: boolean;
  createdAt: string;
}

export interface ClubAdminItem {
  userId: number;
  email: string;
  displayName: string;
  role: ClubRole;
}

export interface ClubSessionItem {
  id: number;
  title: string;
  mode: SessionMode;
  status: SessionStatus;
  durationMinutes: number;
  createdAt: string;
}

export interface AdminClubDetailResponse {
  club: AdminClubSummary;
  admins: ClubAdminItem[];
  recentSessions: ClubSessionItem[];
}

export interface RatingBucketView {
  label: string;
  count: number;
}

export interface TopPlayerRatingView {
  playerId: number;
  name: string;
  clubName: string;
  recRating: number;
  duprRating: number | null;
  guest: boolean;
}

export interface RatingAnalyticsResponse {
  totalPlayers: number;
  guestPlayers: number;
  duprPlayers: number;
  distribution: RatingBucketView[];
  topPlayers: TopPlayerRatingView[];
}

export interface AnnouncementConfig {
  enabled: boolean;
  message: string;
  type: 'info' | 'warning' | 'danger';
}

export interface SystemSettingsResponse {
  defaultMaxClubs: number;
  maintenanceMode: boolean;
  enableRegistration: boolean;
  enableDuprRating: boolean;
  globalAnnouncement: AnnouncementConfig;
}

export interface PublicSystemConfigResponse {
  maintenanceMode: boolean;
  enableRegistration: boolean;
  enableDuprRating: boolean;
  globalAnnouncement: AnnouncementConfig;
}

export interface AdminAuditLogView {
  id: number;
  actorId: number | null;
  actorEmail: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  changesJson: string | null;
  reason: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}
