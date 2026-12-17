/**
 * HTTP client and JWT token persistence layer for the PickleSet backend API.
 * Handles Bearer authentication headers, automatic token clearing on HTTP 401,
 * localized error extraction, and typed endpoint wrappers.
 */
import type {
  AdminAuditLogView,
  AdminClubDetailResponse,
  AdminClubSummary,
  AdminOverviewResponse,
  AdminUserDetailResponse,
  AdminUserSummary,
  AuthResponse,
  Club,
  ClubAdmin,
  ClubSessionItem,
  CourtRotationMode,
  Gender,
  PageResponse,
  PlanTier,
  Player,
  PlayerSessionStatus,
  PublicSystemConfigResponse,
  RatingAnalyticsResponse,
  SessionDetail,
  SessionMode,
  SessionSummary,
  SystemRole,
  SystemSettingsResponse,
  UserStatus,
} from './types';

const TOKEN_KEY = 'pickleset_token';
// Empty string defaults to same-origin requests (Vite proxy in dev). Strip trailing slash for safety.
const BASE_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');

/** Reads the persisted JWT from `localStorage`, or `null` if the user is in guest mode. */
export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

/** Persists a new JWT or clears it when `null` is passed (logout / expired token). */
export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

/**
 * Core fetch wrapper used by all API methods.
 * Attaches the Bearer token when `auth` is true, auto-clears the stored token on 401 responses,
 * surfaces backend `{ error }` messages, and handles empty `204 No Content` replies cleanly.
 */
async function request<T>(path: string, options: RequestInit = {}, auth = true): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (auth) {
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, { ...options, headers });
  } catch {
    throw new Error(
      'Không kết nối được máy chủ. Nếu server miễn phí đang khởi động lại, vui lòng chờ 20–30 giây rồi thử lại.'
    );
  }
  if (!res.ok) {
    // Auto-logout on expired or revoked JWT so the next bootstrap falls back to guest mode.
    if (res.status === 401 && auth) {
      setToken(null);
    }
    let msg = `Lỗi (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore non-json body
    }
    // Helpful dev hint when another local service occupies port 8081 and rejects proxied API calls.
    if (res.status === 403 && msg === 'Forbidden') {
      msg = 'Bị từ chối (403 Forbidden) — kiểm tra lại Backend PickleSet có đang chạy đúng cổng 8081 không.';
    }
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export const api = {
  // --- Auth & Account ---
  register: (email: string, password: string, displayName: string) =>
    request<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, displayName }),
    }, false),

  login: (email: string, password: string) =>
    request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }, false),

  me: () => request<AuthResponse>('/api/auth/me'),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<AuthResponse>('/api/auth/password', {
      method: 'PUT',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  // --- Clubs & Co-Host Admins ---
  listClubs: () => request<Club[]>('/api/clubs'),
  createClub: (name: string) =>
    request<Club>('/api/clubs', { method: 'POST', body: JSON.stringify({ name }) }),
  deleteClub: (clubId: number) =>
    request<void>(`/api/clubs/${clubId}`, { method: 'DELETE' }),

  listAdmins: (clubId: number) => request<ClubAdmin[]>(`/api/clubs/${clubId}/admins`),
  addCoHost: (clubId: number, email: string) =>
    request<ClubAdmin>(`/api/clubs/${clubId}/admins`, {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  removeCoHost: (clubId: number, userId: number) =>
    request<void>(`/api/clubs/${clubId}/admins/${userId}`, { method: 'DELETE' }),

  // --- Club Roster (Players) ---
  listPlayers: (clubId: number) => request<Player[]>(`/api/clubs/${clubId}/players`),
  createPlayer: (
    clubId: number,
    payload: {
      name: string;
      gender: Gender;
      recRating: number;
      duprRating: number | null;
      guest?: boolean;
      notes?: string;
    }
  ) =>
    request<Player>(`/api/clubs/${clubId}/players`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePlayer: (
    clubId: number,
    playerId: number,
    payload: {
      name: string;
      gender: Gender;
      recRating: number;
      duprRating: number | null;
      guest?: boolean;
      notes?: string;
    }
  ) =>
    request<Player>(`/api/clubs/${clubId}/players/${playerId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deletePlayer: (clubId: number, playerId: number) =>
    request<void>(`/api/clubs/${clubId}/players/${playerId}`, { method: 'DELETE' }),

  // --- Club Sessions (List, Create, Batch Delete) ---
  listSessions: (clubId: number) => request<SessionSummary[]>(`/api/clubs/${clubId}/sessions`),

  deleteSessions: (clubId: number, sessionIds: number[]) =>
    request<void>(`/api/clubs/${clubId}/sessions/delete-batch`, {
      method: 'POST',
      body: JSON.stringify({ sessionIds }),
    }),

  deleteAllSessions: (clubId: number) =>
    request<void>(`/api/clubs/${clubId}/sessions`, { method: 'DELETE' }),

  createSession: (
    clubId: number,
    payload: {
      title: string;
      mode: SessionMode;
      courtRotationMode: CourtRotationMode;
      durationMinutes: number;
      maxPlayersPerCourt: number;
      balancedRatio: number;
      courtNames: string[];
      playerIds: number[];
      playerCourtIndex?: Record<number, number>;
      scheduledStartAt?: string;
      deferCheckIn?: boolean;
      targetScore?: number;
      minutesPerMatch?: number;
      courtInitialActive?: boolean[];
      courtOpenTimes?: (string | null)[];
      courtCloseTimes?: (string | null)[];
    }
  ) =>
    request<SessionDetail>(`/api/clubs/${clubId}/sessions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // --- Live Session Detail & Spectator View ---
  getSession: (sessionId: number) => request<SessionDetail>(`/api/sessions/${sessionId}`),

  // Public spectator endpoint requires no JWT; identified by the session's shareable publicCode.
  getPublicSession: (publicCode: string) =>
    request<SessionDetail>(`/api/public/sessions/${publicCode}`, {}, false),

  // --- Live Session Mutations (Participants, Pairing, Scoring, Lifecycle) ---
  addParticipant: (
    sessionId: number,
    payload: {
      existingPlayerId?: number;
      guestName?: string;
      gender?: Gender;
      recRating?: number;
      duprRating?: number | null;
      assignedCourtId?: number | null;
      ticketPaid?: boolean;
    }
  ) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/participants`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateParticipant: (
    sessionId: number,
    playerId: number,
    payload: {
      status?: PlayerSessionStatus;
      ticketPaid?: boolean;
      assignedCourtId?: number;
    }
  ) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/participants/${playerId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateAttendance: (
    sessionId: number,
    updates: { playerId: number; status: PlayerSessionStatus }[],
    regenerateQueue: boolean
  ) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/attendance`, {
      method: 'POST',
      body: JSON.stringify({ updates, regenerateQueue }),
    }),

  cancelMatch: (sessionId: number, matchId: number, countMatch: boolean) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/matches/${matchId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ countMatch }),
    }),

  generateMatches: (sessionId: number) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/generate`, { method: 'POST' }),

  addCourt: (
    sessionId: number,
    payload?: {
      name?: string;
      active?: boolean;
      scheduledOpenTime?: string;
      scheduledCloseTime?: string;
    }
  ) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/courts`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),

  updateCourtState: (
    sessionId: number,
    courtId: number,
    action: 'OPEN' | 'CLOSE_NOW' | 'CLOSE_AFTER_MATCH'
  ) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/courts/${courtId}`, {
      method: 'PATCH',
      body: JSON.stringify({ action }),
    }),

  completeMatch: (sessionId: number, matchId: number, scoreA?: number, scoreB?: number) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/matches/${matchId}/complete`, {
      method: 'POST',
      body: scoreA !== undefined && scoreB !== undefined ? JSON.stringify({ scoreA, scoreB }) : undefined,
    }),

  updateScore: (sessionId: number, matchId: number, scoreA: number, scoreB: number) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/matches/${matchId}/score`, {
      method: 'PATCH',
      body: JSON.stringify({ scoreA, scoreB }),
    }),

  undoMatch: (sessionId: number, matchId: number) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/matches/${matchId}/undo`, {
      method: 'POST',
    }),

  swapPlayer: (sessionId: number, matchId: number, outPlayerId: number, inPlayerId: number) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/matches/${matchId}/swap`, {
      method: 'POST',
      body: JSON.stringify({ outPlayerId, inPlayerId }),
    }),

  endSession: (sessionId: number) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/end`, { method: 'POST' }),

  resetSession: (sessionId: number) =>
    request<SessionDetail>(`/api/sessions/${sessionId}/reset`, { method: 'POST' }),

  getPublicSystemConfig: () =>
    request<PublicSystemConfigResponse>('/api/public/system-config', {}, false),
};

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      qs.set(k, String(v).trim());
    }
  });
  const str = qs.toString();
  return str ? `?${str}` : '';
}

/** Platform Admin Portal API (`/api/admin/**`). Requires SUPPORT, MODERATOR, or SUPER_ADMIN role. */
export const adminApi = {
  getOverview: () => request<AdminOverviewResponse>('/api/admin/overview'),

  listUsers: (params: {
    page?: number;
    size?: number;
    search?: string;
    status?: UserStatus | '';
    role?: SystemRole | '';
    tier?: PlanTier | '';
  }) => request<PageResponse<AdminUserSummary>>(`/api/admin/users${buildQuery(params)}`),

  getUserDetail: (id: number) => request<AdminUserDetailResponse>(`/api/admin/users/${id}`),

  updateUserStatus: (id: number, status: UserStatus, reason?: string) =>
    request<AdminUserSummary>(`/api/admin/users/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, reason: reason || null }),
    }),

  updateUserQuota: (id: number, maxClubs: number, planTier: PlanTier, reason?: string) =>
    request<AdminUserSummary>(`/api/admin/users/${id}/quota`, {
      method: 'PATCH',
      body: JSON.stringify({ maxClubs, planTier, reason: reason || null }),
    }),

  updateUserRole: (id: number, systemRole: SystemRole, reason?: string) =>
    request<AdminUserSummary>(`/api/admin/users/${id}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ systemRole, reason: reason || null }),
    }),

  forceLogoutUser: (id: number) =>
    request<void>(`/api/admin/users/${id}/force-logout`, { method: 'POST' }),

  listClubs: (params: { page?: number; size?: number; search?: string }) =>
    request<PageResponse<AdminClubSummary>>(`/api/admin/clubs${buildQuery(params)}`),

  getClubDetail: (id: number) => request<AdminClubDetailResponse>(`/api/admin/clubs/${id}`),

  transferClubOwner: (id: number, newOwnerEmail: string, reason?: string) =>
    request<AdminClubDetailResponse>(`/api/admin/clubs/${id}/transfer-owner`, {
      method: 'PATCH',
      body: JSON.stringify({ newOwnerEmail, reason: reason || null }),
    }),

  forceCloseSession: (sessionId: number) =>
    request<ClubSessionItem>(`/api/admin/sessions/${sessionId}/force-close`, { method: 'POST' }),

  deleteClub: (id: number) => request<void>(`/api/admin/clubs/${id}`, { method: 'DELETE' }),

  getRatingAnalytics: () => request<RatingAnalyticsResponse>('/api/admin/ratings/analytics'),

  getSettings: () => request<SystemSettingsResponse>('/api/admin/settings'),

  updateSettings: (payload: SystemSettingsResponse) =>
    request<SystemSettingsResponse>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  listAuditLogs: (params: { page?: number; size?: number; action?: string; actorEmail?: string }) =>
    request<PageResponse<AdminAuditLogView>>(`/api/admin/audit-logs${buildQuery(params)}`),

  exportAuditLogsCsv: async (params: { action?: string; actorEmail?: string }) => {
    const token = getToken();
    const res = await fetch(`${BASE_URL}/api/admin/audit-logs/export${buildQuery(params)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error(`Không thể xuất CSV (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'pickleset-audit-logs.csv';
    link.click();
    URL.revokeObjectURL(url);
  },
};
