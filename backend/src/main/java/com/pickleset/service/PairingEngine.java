package com.pickleset.service;

import com.pickleset.domain.Enums;
import org.springframework.stereotype.Component;

import java.util.*;

/**
 * Core doubles matchmaking engine for PickleSet sessions.
 *
 * <p>Generates multi-round 2v2 schedules balancing three competing goals:
 * <ol>
 *   <li><b>Playtime fairness:</b> Players with the fewest matches played and longest rest are always
 *       prioritized via a tight candidate window and a strong {@code fairnessPenalty}.</li>
 *   <li><b>70/30 style mix:</b> Uses a Bresenham-style proportional selector to alternate between
 *       {@code BALANCED} matches (tight overall rating spread + equal team totals) and
 *       {@code MENTOR_MIX} matches (1 stronger + 1 developing player per side, still keeping teams even).</li>
 *   <li><b>Variety:</b> Tracks partner-pair and 4-player-group repeat counts across existing and
 *       newly generated matches, penalizing rematches so players rotate through fresh pairings.</li>
 * </ol>
 * Supports both {@code SHARED_POOL} (rotate across all courts) and {@code PER_COURT} (isolated
 * sub-pool per court) modes.
 */
@Component
public class PairingEngine {

    /** Lightweight player snapshot passed into the pairing engine. */
    public record PlayerCandidate(
            Long playerId,
            double rating,
            int initialMatchesPlayed,
            Long assignedCourtId,
            long lastPlayedEpochMs
    ) {
        public PlayerCandidate(Long playerId, double rating, int initialMatchesPlayed, Long assignedCourtId) {
            this(playerId, rating, initialMatchesPlayed, assignedCourtId, 0L);
        }
    }

    /** Output DTO representing a single scheduled 2v2 match before persistence. */
    public record GeneratedMatch(
            Long courtId,
            int roundOrder,
            Enums.MatchType matchType,
            Long teamAP1Id,
            Long teamAP2Id,
            Long teamBP1Id,
            Long teamBP2Id
    ) {}

    // Default turnaround per game including 3-4 min water break & court rotation
    public static final int DEFAULT_MINUTES_PER_MATCH_11 = 18;
    public static final int DEFAULT_MINUTES_PER_MATCH_15 = 22;

    /**
     * Backwards-compatible overload using the default 11-point (~18m incl. water break) turnaround.
     */
    public List<GeneratedMatch> generateSchedule(
            List<PlayerCandidate> players,
            List<Long> courtIds,
            Enums.CourtRotationMode rotationMode,
            int durationMinutes,
            int balancedRatio,
            int startRoundOrder,
            Map<String, Integer> existingPartnerCounts,
            Map<String, Integer> existingFoursomeCounts
    ) {
        return generateSchedule(
                players, courtIds, rotationMode, durationMinutes,
                DEFAULT_MINUTES_PER_MATCH_11, balancedRatio, startRoundOrder,
                existingPartnerCounts, existingFoursomeCounts
        );
    }

    /**
     * Generates a full schedule of queued matches starting at {@code startRoundOrder},
     * using {@code minutesPerMatch} (18m for 11-pt or 22m for 15-pt incl. water breaks) plus
     * a +1 buffer round per court so fast games never run out of queued matches.
     */
    public List<GeneratedMatch> generateSchedule(
            List<PlayerCandidate> players,
            List<Long> courtIds,
            Enums.CourtRotationMode rotationMode,
            int durationMinutes,
            int minutesPerMatch,
            int balancedRatio,
            int startRoundOrder,
            Map<String, Integer> existingPartnerCounts,
            Map<String, Integer> existingFoursomeCounts
    ) {
        int effectiveMin = Math.max(8, minutesPerMatch);
        int roundsPerCourt = Math.max(1, (int) Math.ceil((double) durationMinutes / effectiveMin) + 1);
        return generateScheduleRounds(
                players, courtIds, rotationMode, roundsPerCourt,
                balancedRatio, startRoundOrder, existingPartnerCounts, existingFoursomeCounts
        );
    }

    /**
     * Picks at most one immediate match per empty active court using exclusively idle players
     * (never overlapping with players already active on another court).
     */
    public List<GeneratedMatch> generateImmediateMatches(
            List<PlayerCandidate> idlePlayers,
            List<Long> emptyCourtIds,
            Enums.CourtRotationMode rotationMode,
            int balancedRatio,
            int roundOrder,
            Map<String, Integer> existingPartnerCounts,
            Map<String, Integer> existingFoursomeCounts
    ) {
        return generateScheduleRounds(
                idlePlayers, emptyCourtIds, rotationMode, 1,
                balancedRatio, roundOrder, existingPartnerCounts, existingFoursomeCounts
        );
    }

    private List<GeneratedMatch> generateScheduleRounds(
            List<PlayerCandidate> players,
            List<Long> courtIds,
            Enums.CourtRotationMode rotationMode,
            int roundsPerCourt,
            int balancedRatio,
            int startRoundOrder,
            Map<String, Integer> existingPartnerCounts,
            Map<String, Integer> existingFoursomeCounts
    ) {
        if (courtIds.isEmpty() || players.size() < 4 || roundsPerCourt < 1) {
            return List.of();
        }

        Map<Long, Integer> matchCounts = new HashMap<>();
        Map<Long, Integer> lastRoundPlayed = new HashMap<>();
        for (PlayerCandidate p : players) {
            matchCounts.put(p.playerId(), p.initialMatchesPlayed());
            lastRoundPlayed.put(p.playerId(), -1);
        }

        Map<String, Integer> partnerCounts = new HashMap<>(existingPartnerCounts);
        Map<String, Integer> foursomeCounts = new HashMap<>(existingFoursomeCounts);
        List<GeneratedMatch> result = new ArrayList<>();

        // PER_COURT: each court draws exclusively from players assigned to that court
        if (rotationMode == Enums.CourtRotationMode.PER_COURT) {
            for (Long courtId : courtIds) {
                List<PlayerCandidate> courtPool = players.stream()
                        .filter(p -> Objects.equals(p.assignedCourtId(), courtId))
                        .toList();
                if (courtPool.size() < 4) {
                    continue;
                }
                int matchSeq = 0;
                for (int r = 0; r < roundsPerCourt; r++) {
                    int roundOrder = startRoundOrder + r;
                    Enums.MatchType type = pickMatchType(matchSeq++, balancedRatio);
                    GeneratedMatch m = pickBestFoursome(
                            courtPool, courtId, roundOrder, type,
                            matchCounts, lastRoundPlayed, partnerCounts, foursomeCounts
                    );
                    if (m != null) {
                        result.add(m);
                        recordMatch(m, roundOrder, matchCounts, lastRoundPlayed, partnerCounts, foursomeCounts);
                    }
                }
            }
            return result;
        }

        // SHARED_POOL: rotate across all courts each round without double-booking a player in the same round
        int matchSeq = 0;
        for (int r = 0; r < roundsPerCourt; r++) {
            int roundOrder = startRoundOrder + r;
            Set<Long> busyInRound = new HashSet<>();
            for (Long courtId : courtIds) {
                List<PlayerCandidate> available = players.stream()
                        .filter(p -> !busyInRound.contains(p.playerId()))
                        .toList();
                if (available.size() < 4) {
                    break;
                }
                Enums.MatchType type = pickMatchType(matchSeq++, balancedRatio);
                GeneratedMatch m = pickBestFoursome(
                        available, courtId, roundOrder, type,
                        matchCounts, lastRoundPlayed, partnerCounts, foursomeCounts
                );
                if (m != null) {
                    result.add(m);
                    busyInRound.add(m.teamAP1Id());
                    busyInRound.add(m.teamAP2Id());
                    busyInRound.add(m.teamBP1Id());
                    busyInRound.add(m.teamBP2Id());
                    recordMatch(m, roundOrder, matchCounts, lastRoundPlayed, partnerCounts, foursomeCounts);
                }
            }
        }
        return result;
    }

    /**
     * Deterministically chooses {@code BALANCED} vs. {@code MENTOR_MIX} for the N-th match so that
     * the running proportion closely tracks {@code balancedRatio}% (default 70/30) without randomness.
     */
    static Enums.MatchType pickMatchType(int matchIndex, int balancedRatio) {
        int clamped = Math.max(0, Math.min(100, balancedRatio));
        if (clamped == 100) return Enums.MatchType.BALANCED;
        if (clamped == 0) return Enums.MatchType.MENTOR_MIX;
        // Bresenham-style proportional distribution so every 10 matches closely hits balancedRatio%
        int prev = (matchIndex * clamped) / 100;
        int curr = ((matchIndex + 1) * clamped) / 100;
        return curr > prev ? Enums.MatchType.BALANCED : Enums.MatchType.MENTOR_MIX;
    }

    /**
     * Evaluates all valid 4-player combinations within strict match-count fairness tiers:
     * players with strictly fewer matches are ALWAYS locked in before any higher-match player
     * can be considered, guaranteeing {@code max - min <= 1} regardless of skill rating spread.
     * Within the same match-count tier, optimizes rest rotation, 70/30 style balance, and variety.
     */
    private GeneratedMatch pickBestFoursome(
            List<PlayerCandidate> available,
            Long courtId,
            int roundOrder,
            Enums.MatchType type,
            Map<Long, Integer> matchCounts,
            Map<Long, Integer> lastRoundPlayed,
            Map<String, Integer> partnerCounts,
            Map<String, Integer> foursomeCounts
    ) {
        if (available.size() < 4) {
            return null;
        }
        // Sort strictly by fewest matches played, then longest rested (roundOrder + lastPlayedAt), then ID
        List<PlayerCandidate> sorted = new ArrayList<>(available);
        sorted.sort(Comparator
                .comparingInt((PlayerCandidate p) -> matchCounts.getOrDefault(p.playerId(), 0))
                .thenComparingInt(p -> lastRoundPlayed.getOrDefault(p.playerId(), -1))
                .thenComparingLong(PlayerCandidate::lastPlayedEpochMs)
                .thenComparingLong(PlayerCandidate::playerId));

        // Strict tiering: lock every lower match-count tier whose size is smaller than remaining slots;
        // only optimize combinations within the boundary tier (capped at 12 longest-rested players).
        List<PlayerCandidate> locked = new ArrayList<>(4);
        List<PlayerCandidate> flexPool = List.of();
        int idx = 0;
        while (locked.size() < 4 && idx < sorted.size()) {
            int tierCount = matchCounts.getOrDefault(sorted.get(idx).playerId(), 0);
            int end = idx;
            while (end < sorted.size()
                    && matchCounts.getOrDefault(sorted.get(end).playerId(), 0) == tierCount) {
                end++;
            }
            List<PlayerCandidate> tier = sorted.subList(idx, end);
            int needed = 4 - locked.size();
            if (tier.size() <= needed) {
                locked.addAll(tier);
                idx = end;
            } else {
                flexPool = new ArrayList<>(tier.subList(0, Math.min(tier.size(), 12)));
                break;
            }
        }

        List<PlayerCandidate[]> candidateFoursomes = new ArrayList<>();
        int needed = 4 - locked.size();
        if (needed == 0) {
            candidateFoursomes.add(locked.toArray(new PlayerCandidate[4]));
        } else {
            collectFoursomeCombos(locked, flexPool, 0, needed, new ArrayList<>(4), candidateFoursomes);
        }

        double bestScore = Double.POSITIVE_INFINITY;
        GeneratedMatch bestMatch = null;
        int[][] splits = {
                {0, 1, 2, 3},
                {0, 2, 1, 3},
                {0, 3, 1, 2}
        };

        for (PlayerCandidate[] four : candidateFoursomes) {
            PlayerCandidate p0 = four[0];
            PlayerCandidate p1 = four[1];
            PlayerCandidate p2 = four[2];
            PlayerCandidate p3 = four[3];

            String foursomeKey = foursomeKey(p0.playerId(), p1.playerId(), p2.playerId(), p3.playerId());
            int foursomeRepeats = foursomeCounts.getOrDefault(foursomeKey, 0);

            // Mild rest penalty within the same match-count tier to discourage back-to-back games
            double restPenalty = 0.0;
            for (PlayerCandidate p : four) {
                int last = lastRoundPlayed.getOrDefault(p.playerId(), -1);
                if (last >= 0) {
                    int gap = roundOrder - last;
                    if (gap <= 1) restPenalty += 3.5;
                    else if (gap == 2) restPenalty += 1.0;
                }
            }

            double maxR = Math.max(Math.max(p0.rating(), p1.rating()), Math.max(p2.rating(), p3.rating()));
            double minR = Math.min(Math.min(p0.rating(), p1.rating()), Math.min(p2.rating(), p3.rating()));
            double spread = maxR - minR;

            for (int[] s : splits) {
                PlayerCandidate a1 = four[s[0]];
                PlayerCandidate a2 = four[s[1]];
                PlayerCandidate b1 = four[s[2]];
                PlayerCandidate b2 = four[s[3]];

                double teamDiff = Math.abs((a1.rating() + a2.rating()) - (b1.rating() + b2.rating()));
                int partnerRepeats = partnerCounts.getOrDefault(pairKey(a1.playerId(), a2.playerId()), 0)
                        + partnerCounts.getOrDefault(pairKey(b1.playerId(), b2.playerId()), 0);

                double stylePenalty;
                if (type == Enums.MatchType.BALANCED) {
                    // Tight skill grouping + balanced teams
                    stylePenalty = teamDiff * 10.0 + spread * 4.5;
                } else {
                    // MENTOR_MIX: encourage 1 stronger + 1 newer per side while keeping teams balanced
                    double pairSpreadA = Math.abs(a1.rating() - a2.rating());
                    double pairSpreadB = Math.abs(b1.rating() - b2.rating());
                    double avgPairSpread = (pairSpreadA + pairSpreadB) / 2.0;
                    // Reward healthy within-team skill gap up to 1.2, but penalize extreme >1.5 mismatches
                    double mentorBonus = Math.min(avgPairSpread, 1.2) * 2.5;
                    double extremePenalty = Math.max(0.0, spread - 1.5) * 6.0;
                    stylePenalty = teamDiff * 10.0 + extremePenalty - mentorBonus;
                }

                double totalCost = restPenalty
                        + stylePenalty
                        + partnerRepeats * 3.0
                        + foursomeRepeats * 4.5;

                if (totalCost < bestScore) {
                    bestScore = totalCost;
                    bestMatch = new GeneratedMatch(
                            courtId, roundOrder, type,
                            a1.playerId(), a2.playerId(), b1.playerId(), b2.playerId()
                    );
                }
            }
        }
        return bestMatch;
    }

    private void collectFoursomeCombos(
            List<PlayerCandidate> locked,
            List<PlayerCandidate> flexPool,
            int startIdx,
            int remaining,
            List<PlayerCandidate> picked,
            List<PlayerCandidate[]> out
    ) {
        if (remaining == 0) {
            PlayerCandidate[] four = new PlayerCandidate[4];
            int pos = 0;
            for (PlayerCandidate p : locked) four[pos++] = p;
            for (PlayerCandidate p : picked) four[pos++] = p;
            out.add(four);
            return;
        }
        for (int i = startIdx; i <= flexPool.size() - remaining; i++) {
            picked.add(flexPool.get(i));
            collectFoursomeCombos(locked, flexPool, i + 1, remaining - 1, picked, out);
            picked.remove(picked.size() - 1);
        }
    }

    /** Updates in-memory fairness and repeat-tracking counters after accepting a generated match. */
    private void recordMatch(
            GeneratedMatch m,
            int roundOrder,
            Map<Long, Integer> matchCounts,
            Map<Long, Integer> lastRoundPlayed,
            Map<String, Integer> partnerCounts,
            Map<String, Integer> foursomeCounts
    ) {
        for (Long id : List.of(m.teamAP1Id(), m.teamAP2Id(), m.teamBP1Id(), m.teamBP2Id())) {
            matchCounts.merge(id, 1, Integer::sum);
            lastRoundPlayed.put(id, roundOrder);
        }
        partnerCounts.merge(pairKey(m.teamAP1Id(), m.teamAP2Id()), 1, Integer::sum);
        partnerCounts.merge(pairKey(m.teamBP1Id(), m.teamBP2Id()), 1, Integer::sum);
        foursomeCounts.merge(
                foursomeKey(m.teamAP1Id(), m.teamAP2Id(), m.teamBP1Id(), m.teamBP2Id()),
                1, Integer::sum
        );
    }

    /** Canonical order-independent key for a 2-player partnership (e.g., {@code "3:7"}). */
    public static String pairKey(Long a, Long b) {
        return a < b ? a + ":" + b : b + ":" + a;
    }

    /** Canonical order-independent key for a 4-player match group (sorted ascending IDs). */
    public static String foursomeKey(Long a, Long b, Long c, Long d) {
        long[] arr = {a, b, c, d};
        Arrays.sort(arr);
        return arr[0] + ":" + arr[1] + ":" + arr[2] + ":" + arr[3];
    }
}
