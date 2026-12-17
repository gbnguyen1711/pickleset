/**
 * Pure, stateless client-side pairing and match-lifecycle engine for offline Quick Lobby sessions.
 * Mirrors the Spring Boot backend's `PairingService` so unauthenticated guests and quick-play hosts
 * get identical fairness/skill-balancing behavior with zero network calls.
 * Because every mutation returns a new `SessionDetail` snapshot, `QuickLobbyWorkspace` can implement
 * multi-step Undo simply by stacking previous snapshots.
 */
import type {
  CourtRotationMode,
  CourtView,
  MatchType,
  MatchView,
  ParticipantView,
  PlayerSessionStatus,
  PlayerSlot,
  PlayerStatView,
  SessionDetail,
  SessionMode,
  SessionStatsView,
} from '../types';

// Average duration per 11-point pickleball doubles game including 3-4 min water break.
const MINUTES_PER_MATCH = 18;

/** Order-independent key for tracking how many times two players have been teammates. */
function pairKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/** Order-independent key for tracking how many times the exact same 4 players have shared a court. */
function foursomeKey(a: number, b: number, c: number, d: number): string {
  return [a, b, c, d].sort((x, y) => x - y).join(':');
}

/**
 * Deterministically distributes BALANCED vs MENTOR_MIX matches across the sequence
 * using a Bresenham-style step test so `balancedRatio` (0–100%) is honored evenly without clumping.
 */
function pickMatchType(matchIndex: number, balancedRatio: number): MatchType {
  const clamped = Math.max(0, Math.min(100, balancedRatio));
  if (clamped === 100) return 'BALANCED';
  if (clamped === 0) return 'MENTOR_MIX';
  const prev = Math.floor((matchIndex * clamped) / 100);
  const curr = Math.floor(((matchIndex + 1) * clamped) / 100);
  return curr > prev ? 'BALANCED' : 'MENTOR_MIX';
}

/**
 * Recomputes session totals, per-player win/loss/point-diff records, and MVP flags.
 * MVP score prioritizes wins first (`wins * 100 + pointDiff`), allowing ties when identical.
 */
export function computeLocalStats(
  participants: ParticipantView[],
  matches: MatchView[]
): SessionStatsView {
  const totalMatches = matches.length;
  const completedMatches = matches.filter((m) => m.status === 'COMPLETED').length;
  const scoredList = matches.filter((m) => m.status === 'COMPLETED' && m.scoreStatus === 'UPDATED');
  const scoredMatches = scoredList.length;
  const pendingScoreMatches = completedMatches - scoredMatches;

  const acc = new Map<number, [number, number, number, number]>();
  for (const m of scoredList) {
    if (m.scoreA == null || m.scoreB == null) continue;
    const diffA = m.scoreA - m.scoreB;
    const winA = diffA > 0 ? 1 : 0;
    const winB = diffA < 0 ? 1 : 0;
    for (const pid of [m.teamAP1.id, m.teamAP2.id]) {
      const s = acc.get(pid) ?? [0, 0, 0, 0];
      s[0]++; s[1] += winA; s[2] += winB; s[3] += diffA;
      acc.set(pid, s);
    }
    for (const pid of [m.teamBP1.id, m.teamBP2.id]) {
      const s = acc.get(pid) ?? [0, 0, 0, 0];
      s[0]++; s[1] += winB; s[2] += winA; s[3] -= diffA;
      acc.set(pid, s);
    }
  }

  let bestMvp = Number.MIN_SAFE_INTEGER;
  if (scoredMatches > 0) {
    for (const s of acc.values()) {
      if (s[0] > 0) bestMvp = Math.max(bestMvp, s[1] * 100 + s[3]);
    }
  }

  const leaderboard: PlayerStatView[] = participants
    .map((p) => {
      const s = acc.get(p.playerId) ?? [0, 0, 0, 0];
      const [scored, wins, losses, pointDiff] = s;
      const winRate = scored > 0 ? Math.round((wins * 1000) / scored) / 10 : 0;
      const mvp = scored > 0 && wins * 100 + pointDiff === bestMvp;
      return {
        playerId: p.playerId,
        name: p.name,
        recRating: p.recRating,
        matchesPlayed: p.matchesPlayed,
        scoredMatches: scored,
        wins,
        losses,
        winRate,
        pointDiff,
        mvp,
      };
    })
    .sort((a, b) => b.wins - a.wins || b.pointDiff - a.pointDiff || b.matchesPlayed - a.matchesPlayed);

  return { totalMatches, completedMatches, scoredMatches, pendingScoreMatches, leaderboard };
}

function toSlot(p: ParticipantView | undefined): PlayerSlot {
  if (!p) return { id: 0, name: 'N/A', recRating: null, duprRating: null };
  return { id: p.playerId, name: p.name, recRating: p.recRating, duprRating: p.duprRating };
}

/**
 * Builds a fresh `SessionDetail` for Quick Lobby (capped at 4 courts, 10 players/court)
 * and immediately generates the initial round-robin schedule.
 */
export function createInitialLocalSession(params: {
  title: string;
  mode: SessionMode;
  courtRotationMode: CourtRotationMode;
  durationMinutes: number;
  balancedRatio: number;
  courtNames: string[];
  players: { id: number; name: string; recRating: number; duprRating: number | null; courtIdx?: number }[];
}): SessionDetail {
  if (params.courtNames.length > 4) {
    throw new Error('Xếp sân nhanh tối đa 4 sân.');
  }
  const maxAllowed = params.courtNames.length * 10;
  if (params.players.length > maxAllowed) {
    throw new Error(`${params.courtNames.length} sân chỉ tối đa ${maxAllowed} người (10 người/sân).`);
  }

  const courts: CourtView[] = params.courtNames.map((name, idx) => ({
    id: idx + 1,
    name: name.trim() || `Sân ${idx + 1}`,
    displayOrder: idx + 1,
    active: true,
    closingAfterMatch: false,
  }));

  const participants: ParticipantView[] = params.players.map((p) => ({
    playerId: p.id,
    name: p.name,
    gender: 'UNSPECIFIED',
    recRating: p.recRating,
    duprRating: p.duprRating,
    guest: true,
    assignedCourtId:
      params.courtRotationMode === 'PER_COURT'
        ? courts[p.courtIdx ?? 0]?.id ?? courts[0].id
        : null,
    status: 'READY',
    ticketPaid: false,
    matchesPlayed: 0,
    lastPlayedAt: null,
  }));

  const base: SessionDetail = {
    session: {
      id: 1,
      clubId: 0,
      title: params.title,
      mode: params.mode,
      courtRotationMode: params.courtRotationMode,
      durationMinutes: params.durationMinutes,
      targetScore: 11,
      minutesPerMatch: MINUTES_PER_MATCH,
      maxPlayersPerCourt: 8,
      balancedRatio: params.balancedRatio,
      publicCode: '',
      status: 'DRAFT',
      createdAt: new Date().toISOString(),
    },
    clubName: params.mode === 'OPEN_PLAY' ? 'Sân Xé Vé' : 'Sân CLB',
    courts,
    participants,
    matches: [],
    stats: computeLocalStats(participants, []),
  };

  return regenerateLocalMatches(base);
}

/**
 * Regenerates all `QUEUED` matches while preserving any `PLAYING` or `COMPLETED` matches.
 * Uses a greedy cost-minimization search over a sliding fairness window of the least-played players
 * to balance court time, team rating parity (or mentor-mix spread), and partner/foursome variety.
 */
export function regenerateLocalMatches(detail: SessionDetail): SessionDetail {
  const active = detail.participants.filter((p) => p.status === 'READY' || p.status === 'PLAYING');
  if (active.length < 4) {
    throw new Error('Cần ít nhất 4 người chơi sẵn sàng để xếp cặp.');
  }

  // Keep in-progress and finished matches intact; seed repetition counters from them so new rounds vary.
  const keptMatches = detail.matches.filter((m) => m.status !== 'QUEUED');
  const partnerCounts = new Map<string, number>();
  const foursomeCounts = new Map<string, number>();
  let maxRound = 0;
  let nextMatchId = keptMatches.reduce((mx, m) => Math.max(mx, m.id), 0) + 1;

  for (const m of keptMatches) {
    maxRound = Math.max(maxRound, m.roundOrder);
    const pk1 = pairKey(m.teamAP1.id, m.teamAP2.id);
    const pk2 = pairKey(m.teamBP1.id, m.teamBP2.id);
    partnerCounts.set(pk1, (partnerCounts.get(pk1) ?? 0) + 1);
    partnerCounts.set(pk2, (partnerCounts.get(pk2) ?? 0) + 1);
    const fk = foursomeKey(m.teamAP1.id, m.teamAP2.id, m.teamBP1.id, m.teamBP2.id);
    foursomeCounts.set(fk, (foursomeCounts.get(fk) ?? 0) + 1);
  }

  const matchCounts = new Map<number, number>();
  const lastRound = new Map<number, number>();
  const byId = new Map<number, ParticipantView>();
  for (const p of detail.participants) byId.set(p.playerId, { ...p });
  for (const p of active) {
    matchCounts.set(p.playerId, p.matchesPlayed);
    lastRound.set(p.playerId, -1);
  }

  const roundsPerCourt = Math.max(1, Math.ceil(detail.session.durationMinutes / MINUTES_PER_MATCH) + 1);
  const newMatches: MatchView[] = [...keptMatches];

  // Track players currently PLAYING on any court so empty courts pick strictly from idle players
  const currentlyPlayingIds = new Set<number>();
  const courtsCurrentlyPlaying = new Set<number>();
  for (const m of keptMatches) {
    if (m.status === 'PLAYING') {
      courtsCurrentlyPlaying.add(m.courtId);
      currentlyPlayingIds.add(m.teamAP1.id);
      currentlyPlayingIds.add(m.teamAP2.id);
      currentlyPlayingIds.add(m.teamBP1.id);
      currentlyPlayingIds.add(m.teamBP2.id);
    }
  }
  for (const p of active) {
    matchCounts.set(p.playerId, p.matchesPlayed + (currentlyPlayingIds.has(p.playerId) ? 1 : 0));
  }

  function collectCombos(
    locked: ParticipantView[],
    flexPool: ParticipantView[],
    startIdx: number,
    remaining: number,
    picked: ParticipantView[],
    out: ParticipantView[][]
  ) {
    if (remaining === 0) {
      out.push([...locked, ...picked]);
      return;
    }
    for (let i = startIdx; i <= flexPool.length - remaining; i++) {
      picked.push(flexPool[i]);
      collectCombos(locked, flexPool, i + 1, remaining - 1, picked, out);
      picked.pop();
    }
  }

  /**
   * Selects the lowest-cost 4-player match using STRICT match-count tiering:
   * players with fewer matches are always locked in before higher-match players can enter,
   * guaranteeing `max - min <= 1` even across wide skill spreads.
   */
  function pickBestFoursome(
    pool: ParticipantView[],
    court: CourtView,
    roundOrder: number,
    type: MatchType
  ): MatchView | null {
    if (pool.length < 4) return null;
    const sorted = [...pool].sort(
      (a, b) =>
        (matchCounts.get(a.playerId) ?? 0) - (matchCounts.get(b.playerId) ?? 0) ||
        (lastRound.get(a.playerId) ?? -1) - (lastRound.get(b.playerId) ?? -1) ||
        a.playerId - b.playerId
    );

    const locked: ParticipantView[] = [];
    let flexPool: ParticipantView[] = [];
    let idx = 0;
    while (locked.length < 4 && idx < sorted.length) {
      const tierCount = matchCounts.get(sorted[idx].playerId) ?? 0;
      let end = idx;
      while (end < sorted.length && (matchCounts.get(sorted[end].playerId) ?? 0) === tierCount) {
        end++;
      }
      const tier = sorted.slice(idx, end);
      const needed = 4 - locked.length;
      if (tier.length <= needed) {
        locked.push(...tier);
        idx = end;
      } else {
        flexPool = tier.slice(0, Math.min(tier.length, 12));
        break;
      }
    }

    const candidateFoursomes: ParticipantView[][] = [];
    const needed = 4 - locked.length;
    if (needed === 0) {
      candidateFoursomes.push(locked);
    } else {
      collectCombos(locked, flexPool, 0, needed, [], candidateFoursomes);
    }

    let bestCost = Number.POSITIVE_INFINITY;
    let best: [ParticipantView, ParticipantView, ParticipantView, ParticipantView] | null = null;
    const splits = [
      [0, 1, 2, 3],
      [0, 2, 1, 3],
      [0, 3, 1, 2],
    ];
    for (const four of candidateFoursomes) {
      const fk = foursomeKey(four[0].playerId, four[1].playerId, four[2].playerId, four[3].playerId);
      const fRep = foursomeCounts.get(fk) ?? 0;
      let restPenalty = 0;
      for (const p of four) {
        const last = lastRound.get(p.playerId) ?? -1;
        if (last >= 0) {
          const gap = roundOrder - last;
          if (gap <= 1) restPenalty += 3.5;
          else if (gap === 2) restPenalty += 1.0;
        }
      }
      const ratings = four.map((x) => x.recRating ?? 3.0);
      const spread = Math.max(...ratings) - Math.min(...ratings);

      for (const s of splits) {
        const a1 = four[s[0]], a2 = four[s[1]], b1 = four[s[2]], b2 = four[s[3]];
        const rA1 = a1.recRating ?? 3.0, rA2 = a2.recRating ?? 3.0;
        const rB1 = b1.recRating ?? 3.0, rB2 = b2.recRating ?? 3.0;
        const teamDiff = Math.abs(rA1 + rA2 - (rB1 + rB2));
        const pRep =
          (partnerCounts.get(pairKey(a1.playerId, a2.playerId)) ?? 0) +
          (partnerCounts.get(pairKey(b1.playerId, b2.playerId)) ?? 0);

        let style: number;
        if (type === 'BALANCED') {
          style = teamDiff * 10.0 + spread * 4.5;
        } else {
          const avgPairSpread = (Math.abs(rA1 - rA2) + Math.abs(rB1 - rB2)) / 2;
          const bonus = Math.min(avgPairSpread, 1.2) * 2.5;
          const extreme = Math.max(0, spread - 1.5) * 6.0;
          style = teamDiff * 10.0 + extreme - bonus;
        }
        const cost = restPenalty + style + pRep * 3.0 + fRep * 4.5;
        if (cost < bestCost) {
          bestCost = cost;
          best = [a1, a2, b1, b2];
        }
      }
    }
    if (!best) return null;
    for (const p of best) {
      matchCounts.set(p.playerId, (matchCounts.get(p.playerId) ?? 0) + 1);
      lastRound.set(p.playerId, roundOrder);
    }
    const pk1 = pairKey(best[0].playerId, best[1].playerId);
    const pk2 = pairKey(best[2].playerId, best[3].playerId);
    partnerCounts.set(pk1, (partnerCounts.get(pk1) ?? 0) + 1);
    partnerCounts.set(pk2, (partnerCounts.get(pk2) ?? 0) + 1);
    const fk = foursomeKey(best[0].playerId, best[1].playerId, best[2].playerId, best[3].playerId);
    foursomeCounts.set(fk, (foursomeCounts.get(fk) ?? 0) + 1);

    return {
      id: nextMatchId++,
      courtId: court.id,
      courtName: court.name,
      roundOrder,
      matchType: type,
      teamAP1: toSlot(best[0]),
      teamAP2: toSlot(best[1]),
      teamBP1: toSlot(best[2]),
      teamBP2: toSlot(best[3]),
      scoreA: null,
      scoreB: null,
      scoreStatus: 'PENDING' as const,
      status: 'QUEUED' as const,
      startedAt: null,
      completedAt: null,
    };
  }

  let seq = 0;
  const nowIso = new Date().toISOString();

  // Step 1: Immediately start a PLAYING match on any empty court using exclusively idle players
  const emptyCourts = detail.courts.filter((c) => !courtsCurrentlyPlaying.has(c.id));
  if (emptyCourts.length > 0) {
    const busyNow = new Set<number>(currentlyPlayingIds);
    const immediateRound = maxRound + 1;
    let startedAny = false;
    for (const court of emptyCourts) {
      const pool =
        detail.session.courtRotationMode === 'PER_COURT'
          ? active.filter((p) => p.assignedCourtId === court.id && !busyNow.has(p.playerId))
          : active.filter((p) => !busyNow.has(p.playerId));
      if (pool.length < 4) continue;
      const m = pickBestFoursome(pool, court, immediateRound, pickMatchType(seq++, detail.session.balancedRatio));
      if (m) {
        m.status = 'PLAYING';
        m.startedAt = nowIso;
        newMatches.push(m);
        startedAny = true;
        for (const pid of [m.teamAP1.id, m.teamAP2.id, m.teamBP1.id, m.teamBP2.id]) {
          busyNow.add(pid);
          const sp = byId.get(pid);
          if (sp && sp.status === 'READY') sp.status = 'PLAYING';
        }
      }
    }
    if (startedAny) maxRound = immediateRound;
  }

  // Step 2: Generate upcoming QUEUED rounds
  if (detail.session.courtRotationMode === 'PER_COURT') {
    for (const court of detail.courts) {
      const pool = active.filter((p) => p.assignedCourtId === court.id);
      if (pool.length < 4) continue;
      for (let r = 0; r < roundsPerCourt; r++) {
        const m = pickBestFoursome(pool, court, maxRound + 1 + r, pickMatchType(seq++, detail.session.balancedRatio));
        if (m) newMatches.push(m);
      }
    }
  } else {
    for (let r = 0; r < roundsPerCourt; r++) {
      const busy = new Set<number>();
      for (const court of detail.courts) {
        const avail = active.filter((p) => !busy.has(p.playerId));
        if (avail.length < 4) break;
        const m = pickBestFoursome(avail, court, maxRound + 1 + r, pickMatchType(seq++, detail.session.balancedRatio));
        if (m) {
          newMatches.push(m);
          busy.add(m.teamAP1.id); busy.add(m.teamAP2.id); busy.add(m.teamBP1.id); busy.add(m.teamBP2.id);
        }
      }
    }
  }

  const nextParticipants = Array.from(byId.values()).sort(
    (a, b) => a.matchesPlayed - b.matchesPlayed || a.name.localeCompare(b.name)
  );
  return {
    ...detail,
    session: { ...detail.session, status: 'LIVE' },
    participants: nextParticipants,
    matches: newMatches,
    stats: computeLocalStats(nextParticipants, newMatches),
  };
}

/**
 * Marks a match `COMPLETED` (optionally recording its score), increments `matchesPlayed` for all 4 players,
 * returns them to `READY`, and auto-promotes the next `QUEUED` match on that court to `PLAYING`.
 */
export function completeLocalMatch(
  detail: SessionDetail,
  matchId: number,
  scoreA?: number,
  scoreB?: number
): SessionDetail {
  const nowIso = new Date().toISOString();
  const byId = new Map(detail.participants.map((p) => [p.playerId, { ...p }]));
  const matches = detail.matches.map((m) => ({ ...m }));
  const target = matches.find((m) => m.id === matchId);
  if (!target || target.status === 'COMPLETED') return detail;

  target.status = 'COMPLETED';
  target.completedAt = nowIso;
  if (scoreA !== undefined && scoreB !== undefined) {
    target.scoreA = scoreA;
    target.scoreB = scoreB;
    target.scoreStatus = 'UPDATED';
  }

  for (const pid of [target.teamAP1.id, target.teamAP2.id, target.teamBP1.id, target.teamBP2.id]) {
    const sp = byId.get(pid);
    if (sp) {
      sp.matchesPlayed += 1;
      sp.lastPlayedAt = nowIso;
      if (sp.status === 'PLAYING') sp.status = 'READY';
    }
  }

  const busyIds = new Set<number>();
  for (const m of matches) {
    if (m.status === 'PLAYING') {
      busyIds.add(m.teamAP1.id);
      busyIds.add(m.teamAP2.id);
      busyIds.add(m.teamBP1.id);
      busyIds.add(m.teamBP2.id);
    }
  }
  const firstQueued = matches.find((m) => m.courtId === target.courtId && m.status === 'QUEUED');
  let canPromoteFirst = false;
  if (firstQueued) {
    const ids = [firstQueued.teamAP1.id, firstQueued.teamAP2.id, firstQueued.teamBP1.id, firstQueued.teamBP2.id];
    const clean = ids.every((pid) => {
      if (busyIds.has(pid)) return false;
      const st = byId.get(pid)?.status;
      return st !== 'LEFT' && st !== 'ABSENT';
    });
    if (clean) {
      const idSet = new Set(ids);
      const maxInNext = Math.max(...ids.map((pid) => byId.get(pid)?.matchesPlayed ?? 0));
      let minOnBench = Number.POSITIVE_INFINITY;
      for (const sp of byId.values()) {
        if ((sp.status === 'READY' || sp.status === 'PLAYING') && !busyIds.has(sp.playerId) && !idSet.has(sp.playerId)) {
          minOnBench = Math.min(minOnBench, sp.matchesPlayed);
        }
      }
      canPromoteFirst = minOnBench >= maxInNext;
    }
  }

  if (canPromoteFirst && firstQueued) {
    firstQueued.status = 'PLAYING';
    firstQueued.startedAt = nowIso;
    for (const pid of [firstQueued.teamAP1.id, firstQueued.teamAP2.id, firstQueued.teamBP1.id, firstQueued.teamBP2.id]) {
      const sp = byId.get(pid);
      if (sp && sp.status === 'READY') sp.status = 'PLAYING';
    }
    const participants = Array.from(byId.values()).sort(
      (a, b) => a.matchesPlayed - b.matchesPlayed || a.name.localeCompare(b.name)
    );
    return { ...detail, participants, matches, stats: computeLocalStats(participants, matches) };
  }

  // Otherwise dynamically generate the strictly fairest next match from currently free players
  const intermediateParticipants = Array.from(byId.values()).sort(
    (a, b) => a.matchesPlayed - b.matchesPlayed || a.name.localeCompare(b.name)
  );
  const intermediate: SessionDetail = {
    ...detail,
    participants: intermediateParticipants,
    matches,
    stats: computeLocalStats(intermediateParticipants, matches),
  };
  const freeCount = intermediateParticipants.filter(
    (p) => (p.status === 'READY' || p.status === 'PLAYING') && !busyIds.has(p.playerId)
  ).length;
  if (freeCount >= 4) {
    return regenerateLocalMatches(intermediate);
  }
  return intermediate;
}

/** Updates or backfills the score of an existing match and recomputes the leaderboard. */
export function updateLocalScore(
  detail: SessionDetail,
  matchId: number,
  scoreA: number,
  scoreB: number
): SessionDetail {
  const matches = detail.matches.map((m) =>
    m.id === matchId ? { ...m, scoreA, scoreB, scoreStatus: 'UPDATED' as const } : m
  );
  return { ...detail, matches, stats: computeLocalStats(detail.participants, matches) };
}

/**
 * Substitutes `outPlayerId` with `inPlayerId` inside a match.
 * If the match is currently `PLAYING`, flips the players' `PLAYING`/`READY` statuses accordingly.
 */
export function swapLocalPlayer(
  detail: SessionDetail,
  matchId: number,
  outPlayerId: number,
  inPlayerId: number
): SessionDetail {
  if (outPlayerId === inPlayerId) return detail;
  const byId = new Map(detail.participants.map((p) => [p.playerId, { ...p }]));
  const inP = byId.get(inPlayerId);
  if (!inP) throw new Error('Không tìm thấy người vào thay.');

  const targetMatch = detail.matches.find((m) => m.id === matchId);
  if (targetMatch?.status === 'PLAYING') {
    const busyCourt = detail.matches.find(
      (m) =>
        m.status === 'PLAYING' &&
        [m.teamAP1.id, m.teamAP2.id, m.teamBP1.id, m.teamBP2.id].includes(inPlayerId)
    );
    if (busyCourt) {
      throw new Error(`${inP.name} đang đánh ở ${busyCourt.courtName} — không thể đổi vào sân này.`);
    }
  }

  const matches = detail.matches.map((m) => {
    if (m.id !== matchId) return m;
    const ids = [m.teamAP1.id, m.teamAP2.id, m.teamBP1.id, m.teamBP2.id];
    if (ids.includes(inPlayerId)) throw new Error('Người này đã có trong trận.');
    const slot = toSlot(inP);
    return {
      ...m,
      teamAP1: m.teamAP1.id === outPlayerId ? slot : m.teamAP1,
      teamAP2: m.teamAP2.id === outPlayerId ? slot : m.teamAP2,
      teamBP1: m.teamBP1.id === outPlayerId ? slot : m.teamBP1,
      teamBP2: m.teamBP2.id === outPlayerId ? slot : m.teamBP2,
    };
  });

  const edited = matches.find((m) => m.id === matchId);
  if (edited?.status === 'PLAYING') {
    const outP = byId.get(outPlayerId);
    if (outP && outP.status === 'PLAYING') outP.status = 'READY';
    if (inP.status === 'READY' || inP.status === 'RESTING') inP.status = 'PLAYING';
  }
  const participants = Array.from(byId.values());
  return { ...detail, participants, matches, stats: computeLocalStats(participants, matches) };
}

/** Adds a walk-in drop-in player mid-session (enforcing the 10-players-per-court cap). */
export function addLocalDropIn(
  detail: SessionDetail,
  guestName: string,
  recRating: number
): SessionDetail {
  const maxAllowed = detail.courts.length * 10;
  if (detail.participants.length >= maxAllowed) {
    throw new Error(`Đã đạt giới hạn ${maxAllowed} người cho ${detail.courts.length} sân (10 người/sân).`);
  }
  const nextId = detail.participants.reduce((mx, p) => Math.max(mx, p.playerId), 0) + 1;
  const newP: ParticipantView = {
    playerId: nextId,
    name: guestName.trim(),
    gender: 'UNSPECIFIED',
    recRating,
    duprRating: null,
    guest: true,
    assignedCourtId: detail.session.courtRotationMode === 'PER_COURT' ? detail.courts[0]?.id ?? null : null,
    status: 'READY',
    ticketPaid: true,
    matchesPlayed: 0,
    lastPlayedAt: null,
  };
  const participants = [...detail.participants, newP];
  return { ...detail, participants, stats: computeLocalStats(participants, detail.matches) };
}

/** Patches a participant's availability status (`READY`/`RESTING`/`LEFT`) or ticket-paid flag. */
export function updateLocalParticipant(
  detail: SessionDetail,
  playerId: number,
  patch: { status?: PlayerSessionStatus; ticketPaid?: boolean }
): SessionDetail {
  const participants = detail.participants.map((p) =>
    p.playerId === playerId ? { ...p, ...patch } : p
  );
  return { ...detail, participants, stats: computeLocalStats(participants, detail.matches) };
}

/** Ends the session: discards remaining `QUEUED` matches and releases any `PLAYING` players back to `READY`. */
export function endLocalSession(detail: SessionDetail): SessionDetail {
  const matches = detail.matches.filter((m) => m.status !== 'QUEUED');
  const participants = detail.participants.map((p) =>
    p.status === 'PLAYING' ? { ...p, status: 'READY' as const } : p
  );
  return {
    ...detail,
    session: { ...detail.session, status: 'ENDED' },
    participants,
    matches,
    stats: computeLocalStats(participants, matches),
  };
}

/** Resets a session back to `DRAFT`, clearing all matches and match counts while keeping `LEFT` players marked out. */
export function resetLocalSession(detail: SessionDetail): SessionDetail {
  const participants = detail.participants.map((p) => ({
    ...p,
    matchesPlayed: 0,
    lastPlayedAt: null,
    status: p.status === 'LEFT' ? ('LEFT' as const) : ('READY' as const),
  }));
  return {
    ...detail,
    session: { ...detail.session, status: 'DRAFT' },
    participants,
    matches: [],
    stats: computeLocalStats(participants, []),
  };
}
