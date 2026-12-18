package com.pickleset.service;

import org.springframework.stereotype.Service;

import java.util.*;

/**
 * Single-court Golden Cycle + Infinite Loop pairing engine for 4-10 club players.
 *
 * <p>Design guarantees:
 * <ul>
 *   <li>Pure additive team strength difference {@code |(A1 + A2) - (B1 + B2)|} (no weighting).</li>
 *   <li>Two-tier diff cap: no cap for {@code N <= 5}; prefer {@code <= 0.95} for {@code N >= 6},
 *       auto-relaxing to {@code minPossibleDiff + 0.30} when extreme skill cliffs make {@code <= 0.95}
 *       mathematically impossible.</li>
 *   <li>Deterministic per-session tie-breaking for equal-rating players and variety optimization
 *       when the entire pool is flat ({@code max - min <= 0.30}).</li>
 *   <li>Tailored Golden Cycles for {@code N = 4, 5, 6, 7, 8, 9, 10} with circular loop-seam ordering
 *       (preventing cold benches and back-to-back fatigue across loop boundaries) and carrier rotation
 *       so no stronger player repeatedly carries the weakest player.</li>
 *   <li>Smart phase alignment when live attendance changes (latecomer check-in, early leave, cancel).</li>
 * </ul>
 */
@Service
public class PairingEngine {

    public static final int MIN_PLAYERS = 4;
    public static final int MAX_PLAYERS = 10;
    public static final double PREFERRED_DIFF_CAP = 0.95;
    public static final double FALLBACK_DIFF_MARGIN = 0.30;
    public static final double FLAT_POOL_SPREAD = 0.30;
    private static final double EPS = 1e-9;

    /**
     * Snapshot of an active player's rating and effective match fairness state.
     */
    public record PlayerCandidate(
            Long playerId,
            double rating,
            int effectiveMatches,
            long lastPlayedAtMs
    ) {}

    /**
     * Output doubles match scheduled onto the single session court.
     */
    public record GeneratedMatch(
            Long courtId,
            int roundOrder,
            Long teamAP1Id,
            Long teamAP2Id,
            Long teamBP1Id,
            Long teamBP2Id
    ) {}

    /**
     * Internal 2v2 pairing specification before assigning court and roundOrder.
     */
    record MatchSpec(Long a1, Long a2, Long b1, Long b2) {
        boolean contains(Long pid) {
            return a1.equals(pid) || a2.equals(pid) || b1.equals(pid) || b2.equals(pid);
        }

        List<Long> players() {
            return List.of(a1, a2, b1, b2);
        }

        double teamDiff(Map<Long, Double> ratings) {
            double teamA = ratings.getOrDefault(a1, 3.0) + ratings.getOrDefault(a2, 3.0);
            double teamB = ratings.getOrDefault(b1, 3.0) + ratings.getOrDefault(b2, 3.0);
            return Math.abs(teamA - teamB);
        }

        double ratingSpread(Map<Long, Double> ratings) {
            double r1 = ratings.getOrDefault(a1, 3.0);
            double r2 = ratings.getOrDefault(a2, 3.0);
            double r3 = ratings.getOrDefault(b1, 3.0);
            double r4 = ratings.getOrDefault(b2, 3.0);
            double max = Math.max(Math.max(r1, r2), Math.max(r3, r4));
            double min = Math.min(Math.min(r1, r2), Math.min(r3, r4));
            return max - min;
        }

        Long partnerOf(Long pid) {
            if (a1.equals(pid)) return a2;
            if (a2.equals(pid)) return a1;
            if (b1.equals(pid)) return b2;
            if (b2.equals(pid)) return b1;
            return null;
        }

        String pairKeyA() { return pairKey(a1, a2); }
        String pairKeyB() { return pairKey(b1, b2); }
        String foursomeKey() { return PairingEngine.foursomeKey(a1, a2, b1, b2); }
    }

    /**
     * Generates the next full Golden Cycle of matches (plus at most one alignment bridge match when
     * live attendance changes leave an uneven match-count spread) for a single court.
     *
     * @param candidates          4-10 active players (READY / PLAYING)
     * @param courtId             the single session court ID
     * @param startRoundOrder     roundOrder for the first generated match
     * @param cycleIndex          0-based cycle number (enables clean Vòng 2+ Mix / rest-pair variations)
     * @param sessionSeed         deterministic per-session seed for equal-rating shuffling
     * @param currentlyPlayingIds IDs currently on court in a PLAYING match (empty if court is idle)
     * @param historicalPartners  partner counts from completed/playing/queued matches so far
     * @param lastCarrierOfWeakest partner who most recently carried the weakest player (nullable)
     * @return ordered list of matches to enqueue
     */
    public List<GeneratedMatch> generateCycleQueue(
            List<PlayerCandidate> candidates,
            Long courtId,
            int startRoundOrder,
            int cycleIndex,
            long sessionSeed,
            Set<Long> currentlyPlayingIds,
            Map<String, Integer> historicalPartners,
            Long lastCarrierOfWeakest
    ) {
        if (candidates == null || candidates.size() < MIN_PLAYERS || courtId == null) {
            return List.of();
        }
        List<PlayerCandidate> pool = candidates.size() > MAX_PLAYERS
                ? candidates.subList(0, MAX_PLAYERS)
                : new ArrayList<>(candidates);

        List<PlayerCandidate> sorted = sortByRatingDeterministic(pool, sessionSeed);
        Map<Long, Double> ratings = new HashMap<>();
        Map<Long, Integer> effMap = new HashMap<>();
        Map<Long, Long> lastPlayedMap = new HashMap<>();
        for (PlayerCandidate c : sorted) {
            ratings.put(c.playerId(), c.rating());
            effMap.put(c.playerId(), c.effectiveMatches());
            lastPlayedMap.put(c.playerId(), c.lastPlayedAtMs());
        }

        Map<String, Integer> partnerCounts = new HashMap<>();
        if (historicalPartners != null) {
            partnerCounts.putAll(historicalPartners);
        }
        Set<Long> playingSet = currentlyPlayingIds != null ? new HashSet<>(currentlyPlayingIds) : new HashSet<>();
        Long weakestId = sorted.get(sorted.size() - 1).playerId();
        boolean isFlatPool = (sorted.get(0).rating() - sorted.get(sorted.size() - 1).rating()) <= FLAT_POOL_SPREAD + EPS;

        List<MatchSpec> output = new ArrayList<>();
        Long prevCarrier = lastCarrierOfWeakest;

        // Step 1: Check whether a single bridge match is needed to close an uneven effective-match gap (>= 2)
        // or to finish a partial +/-1 catch-up wave that does not match any foursome in the new Golden Cycle.
        int minEff = effMap.values().stream().mapToInt(Integer::intValue).min().orElse(0);
        int maxEff = effMap.values().stream().mapToInt(Integer::intValue).max().orElse(0);

        List<MatchSpec> baseCycle = buildGoldenCycle(
                sorted, ratings, cycleIndex, isFlatPool, partnerCounts, prevCarrier
        );

        boolean needsBridge = false;
        if (maxEff - minEff >= 2) {
            needsBridge = true;
        } else if (maxEff - minEff == 1) {
            List<Long> minEffPlayers = sorted.stream()
                    .map(PlayerCandidate::playerId)
                    .filter(pid -> effMap.get(pid) == minEff)
                    .toList();
            if (minEffPlayers.size() <= 4) {
                final Set<Long> activePlaying = playingSet;
                boolean coveredByCycle = baseCycle.stream()
                        .anyMatch(ms -> minEffPlayers.stream().allMatch(ms::contains)
                                && (sorted.size() < 8 || ms.players().stream().noneMatch(activePlaying::contains)));
                if (!coveredByCycle) {
                    needsBridge = true;
                }
            }
        }

        if (needsBridge) {
            MatchSpec bridge = buildAlignmentBridgeMatch(
                    sorted, ratings, effMap, lastPlayedMap, playingSet, partnerCounts, weakestId, prevCarrier, isFlatPool
            );
            output.add(bridge);
            for (Long pid : bridge.players()) {
                effMap.merge(pid, 1, Integer::sum);
            }
            partnerCounts.merge(bridge.pairKeyA(), 1, Integer::sum);
            partnerCounts.merge(bridge.pairKeyB(), 1, Integer::sum);
            if (bridge.contains(weakestId)) {
                prevCarrier = bridge.partnerOf(weakestId);
            }
            playingSet = new HashSet<>(bridge.players());
            // Rebuild cycle with updated partner counts and seam carrier
            baseCycle = buildGoldenCycle(
                    sorted, ratings, cycleIndex, isFlatPool, partnerCounts, prevCarrier
            );
        }

        // Step 2: Smart phase alignment — rotate the Golden Cycle to start at index k that best matches
        // lowest effective-match players, minimizes overlap with currently playing players, and avoids
        // repeating the same carrier for the weakest player across the seam.
        int startIdx = pickBestCycleRotation(
                baseCycle, effMap, lastPlayedMap, playingSet, weakestId, prevCarrier, cycleIndex == 0 && playingSet.isEmpty()
        );
        for (int i = 0; i < baseCycle.size(); i++) {
            output.add(baseCycle.get((startIdx + i) % baseCycle.size()));
        }

        List<GeneratedMatch> result = new ArrayList<>(output.size());
        int round = startRoundOrder;
        for (MatchSpec ms : output) {
            result.add(new GeneratedMatch(courtId, round++, ms.a1(), ms.a2(), ms.b1(), ms.b2()));
        }
        return result;
    }

    /**
     * Returns the canonical Golden Cycle length for a given player count (4-10).
     */
    public int canonicalCycleLength(int playerCount) {
        return switch (playerCount) {
            case 4 -> 2;
            case 5 -> 5;
            case 6 -> 3;
            case 7 -> 7;
            case 8 -> 6;
            case 9 -> 9;
            case 10 -> 5;
            default -> Math.max(2, playerCount);
        };
    }

    // -------------------------------------------------------------------------
    // Golden Cycle Dispatch (N = 4..10)
    // -------------------------------------------------------------------------

    List<MatchSpec> buildGoldenCycle(
            List<PlayerCandidate> sorted,
            Map<Long, Double> ratings,
            int cycleIndex,
            boolean isFlatPool,
            Map<String, Integer> historicalPartners,
            Long prevCarrierOfWeakest
    ) {
        int n = sorted.size();
        List<Long> ids = sorted.stream().map(PlayerCandidate::playerId).toList();
        return switch (n) {
            case 4 -> buildCycle4(ids, ratings);
            case 5 -> buildCycle5(ids, ratings, isFlatPool, prevCarrierOfWeakest);
            case 6 -> buildCycle6(ids, ratings, cycleIndex, isFlatPool, historicalPartners, prevCarrierOfWeakest);
            case 7 -> buildCycle7(ids, ratings, isFlatPool, historicalPartners, prevCarrierOfWeakest);
            case 8 -> buildCycle8(ids, ratings, cycleIndex, isFlatPool, historicalPartners, prevCarrierOfWeakest);
            case 9 -> buildCycle9(ids, ratings, isFlatPool, historicalPartners, prevCarrierOfWeakest);
            case 10 -> buildCycle10(ids, ratings, cycleIndex, isFlatPool, prevCarrierOfWeakest);
            default -> throw new IllegalArgumentException("Số người chơi trên 1 sân phải từ 4 đến 10.");
        };
    }

    // -------------------------------------------------------------------------
    // N = 4: Loop 2-3 matches (equal every 1 match)
    // -------------------------------------------------------------------------

    private List<MatchSpec> buildCycle4(List<Long> ids, Map<Long, Double> ratings) {
        Long p1 = ids.get(0), p2 = ids.get(1), p3 = ids.get(2), p4 = ids.get(3);
        MatchSpec m1 = new MatchSpec(p1, p4, p2, p3);
        MatchSpec m2 = new MatchSpec(p1, p3, p2, p4);
        MatchSpec m3 = new MatchSpec(p1, p2, p3, p4);
        if (m3.teamDiff(ratings) <= PREFERRED_DIFF_CAP + EPS) {
            return List.of(m1, m2, m3);
        }
        return List.of(m1, m2);
    }

    // -------------------------------------------------------------------------
    // N = 5: Style 5B — Loop 5 matches (each player plays 4, rests 1 evenly)
    // -------------------------------------------------------------------------

    private List<MatchSpec> buildCycle5(
            List<Long> ids,
            Map<Long, Double> ratings,
            boolean isFlatPool,
            Long prevCarrierOfWeakest
    ) {
        // Rest order: #5 (Balanced Top 4 first), then #4, #3, #2, #1
        int[] restIndices = {4, 3, 2, 1, 0};
        Long weakestId = ids.get(4);
        List<List<MatchSpec>> optionsPerMatch = new ArrayList<>(5);
        double[] minDiffPerMatch = new double[5];

        for (int m = 0; m < 5; m++) {
            List<Long> four = new ArrayList<>(4);
            for (int i = 0; i < 5; i++) {
                if (i != restIndices[m]) four.add(ids.get(i));
            }
            List<MatchSpec> splits = allThreeSplits(four.get(0), four.get(1), four.get(2), four.get(3));
            double minD = splits.stream().mapToDouble(s -> s.teamDiff(ratings)).min().orElse(0.0);
            minDiffPerMatch[m] = minD;
            // Allow up to +0.45 tolerance over minDiff so stronger players rotate carrying #5 without catastrophic splits
            double tolerance = isFlatPool ? 1.0 : 0.45;
            List<MatchSpec> allowed = splits.stream()
                    .filter(s -> s.teamDiff(ratings) <= minD + tolerance + EPS)
                    .toList();
            optionsPerMatch.add(allowed.isEmpty() ? splits : allowed);
        }

        // Exhaustive search over at most 3^5 = 243 combinations
        List<MatchSpec> best = null;
        double bestScore = Double.MAX_VALUE;
        int[] choice = new int[5];

        while (true) {
            List<MatchSpec> candidate = new ArrayList<>(5);
            for (int m = 0; m < 5; m++) {
                candidate.add(optionsPerMatch.get(m).get(choice[m]));
            }
            double score = scoreCycle5(candidate, ratings, weakestId, prevCarrierOfWeakest, isFlatPool);
            if (score < bestScore - EPS) {
                bestScore = score;
                best = candidate;
            }
            int pos = 4;
            while (pos >= 0) {
                choice[pos]++;
                if (choice[pos] < optionsPerMatch.get(pos).size()) break;
                choice[pos] = 0;
                pos--;
            }
            if (pos < 0) break;
        }
        return best != null ? best : List.of(
                optionsPerMatch.get(0).get(0), optionsPerMatch.get(1).get(0),
                optionsPerMatch.get(2).get(0), optionsPerMatch.get(3).get(0),
                optionsPerMatch.get(4).get(0)
        );
    }

    private double scoreCycle5(
            List<MatchSpec> cycle,
            Map<Long, Double> ratings,
            Long weakestId,
            Long prevCarrierOfWeakest,
            boolean isFlatPool
    ) {
        Map<String, Integer> partners = new HashMap<>();
        Map<Long, Integer> carrierCounts = new HashMap<>();
        Long prevCarrier = prevCarrierOfWeakest;
        double score = 0.0;

        // Match 0 rests #5; strongly prefer minimal diff on Match 0 (Top 4 balanced)
        score += cycle.get(0).teamDiff(ratings) * (isFlatPool ? 0.5 : 4.0);

        for (int i = 0; i < cycle.size(); i++) {
            MatchSpec ms = cycle.get(i);
            int repA = partners.merge(ms.pairKeyA(), 1, Integer::sum) - 1;
            int repB = partners.merge(ms.pairKeyB(), 1, Integer::sum) - 1;
            score += (repA + repB) * 14.0;

            double diff = ms.teamDiff(ratings);
            score += diff * (isFlatPool ? 0.2 : 2.5);

            if (ms.contains(weakestId)) {
                Long carrier = ms.partnerOf(weakestId);
                int cCount = carrierCounts.merge(carrier, 1, Integer::sum);
                if (cCount > 1) {
                    score += (cCount - 1) * 18.0; // Strongly distribute carrying #5 across different players
                }
                if (carrier.equals(prevCarrier)) {
                    score += 25.0; // Never carry #5 two matches in a row
                }
                prevCarrier = carrier;
            }
        }
        return score;
    }

    // -------------------------------------------------------------------------
    // N = 6: Exact 15 resting-pair partitions x 27 splits = 405 candidates
    //        Loop 3 matches (play 2, rest 1 rhythm forever, 0 partner repeats)
    // -------------------------------------------------------------------------

    private List<MatchSpec> buildCycle6(
            List<Long> ids,
            Map<Long, Double> ratings,
            int cycleIndex,
            boolean isFlatPool,
            Map<String, Integer> historicalPartners,
            Long prevCarrierOfWeakest
    ) {
        Long weakestId = ids.get(5);
        List<int[][]> partitions = generateSixPlayerPartitions(); // All 15 partitions into 3 pairs

        List<MatchSpec> bestCycle = null;
        double bestScore = Double.MAX_VALUE;

        // Precompute the global minimum achievable maxDiff across all 405 candidates for Tier-2 fallback
        double globalMinMaxDiff = Double.MAX_VALUE;
        for (int[][] part : partitions) {
            double[] minD = new double[3];
            for (int r = 0; r < 3; r++) {
                int[] pA = part[(r + 1) % 3];
                int[] pB = part[(r + 2) % 3];
                minD[r] = minSplitDiff(
                        ids.get(pA[0]), ids.get(pA[1]), ids.get(pB[0]), ids.get(pB[1]), ratings
                );
            }
            globalMinMaxDiff = Math.min(globalMinMaxDiff, Math.max(minD[0], Math.max(minD[1], minD[2])));
        }
        double activeCap = globalMinMaxDiff <= PREFERRED_DIFF_CAP + EPS
                ? PREFERRED_DIFF_CAP
                : globalMinMaxDiff + FALLBACK_DIFF_MARGIN;

        for (int[][] part : partitions) {
            // Each of the 3 pairs rests once -> yields 3 foursomes of 4 players
            List<List<MatchSpec>> splitsPerMatch = new ArrayList<>(3);
            for (int r = 0; r < 3; r++) {
                int[] pA = part[(r + 1) % 3];
                int[] pB = part[(r + 2) % 3];
                splitsPerMatch.add(allThreeSplits(
                        ids.get(pA[0]), ids.get(pA[1]), ids.get(pB[0]), ids.get(pB[1])
                ));
            }

            for (MatchSpec m0 : splitsPerMatch.get(0)) {
                for (MatchSpec m1 : splitsPerMatch.get(1)) {
                    for (MatchSpec m2 : splitsPerMatch.get(2)) {
                        List<MatchSpec> ordered = orderCycle6(m0, m1, m2, ratings, weakestId, prevCarrierOfWeakest);
                        double score = scoreCycle6(
                                ordered, ratings, activeCap, weakestId, prevCarrierOfWeakest,
                                cycleIndex, isFlatPool, historicalPartners
                        );
                        if (score < bestScore - EPS) {
                            bestScore = score;
                            bestCycle = ordered;
                        }
                    }
                }
            }
        }
        return bestCycle;
    }

    private List<MatchSpec> orderCycle6(
            MatchSpec m0, MatchSpec m1, MatchSpec m2,
            Map<Long, Double> ratings, Long weakestId, Long prevCarrierOfWeakest
    ) {
        List<MatchSpec> arr = new ArrayList<>(List.of(m0, m1, m2));
        // Put the tightest rating spread (Top-4 balanced) first
        arr.sort(Comparator
                .comparingDouble((MatchSpec ms) -> ms.contains(weakestId) ? 1.0 : 0.0)
                .thenComparingDouble(ms -> ms.ratingSpread(ratings))
                .thenComparingDouble(ms -> ms.teamDiff(ratings)));
        // If Match 1 and Match 2 both contain weakestId, ensure the first one doesn't repeat prevCarrierOfWeakest
        if (prevCarrierOfWeakest != null && arr.get(1).contains(weakestId) && arr.get(2).contains(weakestId)) {
            if (prevCarrierOfWeakest.equals(arr.get(1).partnerOf(weakestId))
                    && !prevCarrierOfWeakest.equals(arr.get(2).partnerOf(weakestId))) {
                Collections.swap(arr, 1, 2);
            }
        }
        return arr;
    }

    private double scoreCycle6(
            List<MatchSpec> cycle,
            Map<Long, Double> ratings,
            double activeCap,
            Long weakestId,
            Long prevCarrierOfWeakest,
            int cycleIndex,
            boolean isFlatPool,
            Map<String, Integer> historicalPartners
    ) {
        double score = 0.0;
        Map<String, Integer> localPartners = new HashMap<>();
        Map<Long, Integer> carrierCounts = new HashMap<>();

        for (int i = 0; i < 3; i++) {
            MatchSpec ms = cycle.get(i);
            double diff = ms.teamDiff(ratings);
            if (diff > activeCap + EPS) {
                score += 500.0 + (diff - activeCap) * 200.0;
            }
            score += diff * (isFlatPool ? 0.3 : 10.0);

            int repA = localPartners.merge(ms.pairKeyA(), 1, Integer::sum) - 1;
            int repB = localPartners.merge(ms.pairKeyB(), 1, Integer::sum) - 1;
            score += (repA + repB) * 120.0; // Strictly prefer 0 partner repeats inside the 3-match cycle

            if (ms.contains(weakestId)) {
                Long carrier = ms.partnerOf(weakestId);
                int cc = carrierCounts.merge(carrier, 1, Integer::sum);
                if (cc > 1) score += 80.0; // Never have the same player carry #6 twice in 3 matches
                if (i == 0 && carrier.equals(prevCarrierOfWeakest)) {
                    score += 12.0;
                }
            }

            // On Vòng 2+, gently reward fresh partner combos when balance stays equally tight (<= ~0.15 diff delta)
            if (cycleIndex > 0 && historicalPartners != null) {
                int histA = historicalPartners.getOrDefault(ms.pairKeyA(), 0);
                int histB = historicalPartners.getOrDefault(ms.pairKeyB(), 0);
                score += (histA + histB) * (isFlatPool ? 8.0 : 0.6);
            }
        }

        // Strongly prefer Match 1 being the tightest balanced match (smallest spread, resting weakest)
        MatchSpec first = cycle.get(0);
        score += first.ratingSpread(ratings) * (isFlatPool ? 0.0 : 2.0);
        if (first.contains(weakestId)) {
            score += 3.0;
        }
        return score;
    }

    /** Generates all 15 unique partitions of indices {0..5} into 3 unordered pairs. */
    private List<int[][]> generateSixPlayerPartitions() {
        List<int[][]> result = new ArrayList<>(15);
        for (int b = 1; b <= 5; b++) {
            int[] rem = new int[4];
            int idx = 0;
            for (int i = 1; i <= 5; i++) {
                if (i != b) rem[idx++] = i;
            }
            result.add(new int[][]{{0, b}, {rem[0], rem[1]}, {rem[2], rem[3]}});
            result.add(new int[][]{{0, b}, {rem[0], rem[2]}, {rem[1], rem[3]}});
            result.add(new int[][]{{0, b}, {rem[0], rem[3]}, {rem[1], rem[2]}});
        }
        return result;
    }

    // -------------------------------------------------------------------------
    // N = 7: Loop 7 matches (each plays 4, rests 3)
    //        Uses cyclic difference pattern {0, 1, 3, 5} mod 7:
    //        Guarantees MAX 2 consecutive plays and MAX 1 consecutive rest
    //        for ALL 7 players simultaneously (including across the loop seam!).
    // -------------------------------------------------------------------------

    private List<MatchSpec> buildCycle7(
            List<Long> ids,
            Map<Long, Double> ratings,
            boolean isFlatPool,
            Map<String, Integer> historicalPartners,
            Long prevCarrierOfWeakest
    ) {
        // In cyclic {0, 1, 3, 5} mod 7, Match m includes slot i iff (m - i) mod 7 in {0, 1, 3, 5}
        // Equivalently, Match 0 includes slots {0, 2, 4, 6} (since (0 - i) mod 7 in {0, 1, 3, 5} -> i in {0, 6, 4, 2}).
        int[][] cyclicMasks = buildCyclicMasks(7, new int[]{0, 1, 3, 5});
        Long weakestId = ids.get(6);

        // Search all 720 permutations fixing slot 0 (up to rotation) — actually fix Match 0's 4 slots
        // by trying all 720 slot assignments (fixing ids[0] at slot 0 covers every unique cyclic placement!)
        List<MatchSpec> bestCycle = null;
        double bestScore = Double.MAX_VALUE;

        // First compute best achievable maxDiff cap across cyclic placements
        int[] perm = new int[]{0, 1, 2, 3, 4, 5, 6};
        // Fix perm[0] = 0 (strongest player at slot 0); permute indices 1..6 (6! = 720 permutations)
        List<int[]> perms = new ArrayList<>(720);
        generatePermutationsFromIndex(perm, 1, perms);

        double globalMinMaxDiff = Double.MAX_VALUE;
        for (int[] p : perms) {
            double worstM = 0.0;
            for (int m = 0; m < 7; m++) {
                double md = minSplitDiff(
                        ids.get(p[cyclicMasks[m][0]]), ids.get(p[cyclicMasks[m][1]]),
                        ids.get(p[cyclicMasks[m][2]]), ids.get(p[cyclicMasks[m][3]]), ratings
                );
                worstM = Math.max(worstM, md);
            }
            globalMinMaxDiff = Math.min(globalMinMaxDiff, worstM);
        }
        double activeCap = globalMinMaxDiff <= PREFERRED_DIFF_CAP + EPS
                ? PREFERRED_DIFF_CAP
                : globalMinMaxDiff + FALLBACK_DIFF_MARGIN;

        for (int[] p : perms) {
            // Quick lower-bound reject if any foursome's minimum diff already blows past activeCap + margin
            double worstMinD = 0.0;
            int top4MatchIdx = -1;
            for (int m = 0; m < 7; m++) {
                int a = p[cyclicMasks[m][0]], b = p[cyclicMasks[m][1]];
                int c = p[cyclicMasks[m][2]], d = p[cyclicMasks[m][3]];
                if (a < 4 && b < 4 && c < 4 && d < 4) {
                    top4MatchIdx = m;
                }
                double md = minSplitDiff(ids.get(a), ids.get(b), ids.get(c), ids.get(d), ratings);
                if (md > worstMinD) worstMinD = md;
            }
            if (worstMinD > activeCap + 0.35 && bestCycle != null) {
                continue;
            }

            // Rotate the 7-match circle so the Top-4 balanced match (or tightest spread match) is Match 0
            int rot = top4MatchIdx >= 0 ? top4MatchIdx : findTightestSpreadMatch(cyclicMasks, p, ids, ratings, weakestId);

            List<MatchSpec> candidate = new ArrayList<>(7);
            Map<String, Integer> localPartners = new HashMap<>();
            Map<Long, Integer> carrierCounts = new HashMap<>();
            Long prevCarrier = prevCarrierOfWeakest;
            double score = (top4MatchIdx >= 0 ? 0.0 : 8.0);

            for (int step = 0; step < 7; step++) {
                int m = (rot + step) % 7;
                Long i0 = ids.get(p[cyclicMasks[m][0]]);
                Long i1 = ids.get(p[cyclicMasks[m][1]]);
                Long i2 = ids.get(p[cyclicMasks[m][2]]);
                Long i3 = ids.get(p[cyclicMasks[m][3]]);
                MatchSpec picked = pickBestSplitForCycle(
                        i0, i1, i2, i3, ratings, activeCap, localPartners, historicalPartners,
                        carrierCounts, weakestId, prevCarrier, isFlatPool
                );
                candidate.add(picked);

                double d = picked.teamDiff(ratings);
                if (d > activeCap + EPS) {
                    score += 400.0 + (d - activeCap) * 200.0;
                }
                score += d * (isFlatPool ? 0.2 : 8.0);
                int repA = localPartners.merge(picked.pairKeyA(), 1, Integer::sum) - 1;
                int repB = localPartners.merge(picked.pairKeyB(), 1, Integer::sum) - 1;
                score += (repA + repB) * 60.0;

                if (picked.contains(weakestId)) {
                    Long carrier = picked.partnerOf(weakestId);
                    int cc = carrierCounts.merge(carrier, 1, Integer::sum);
                    if (cc > 1) score += (cc - 1) * 45.0;
                    if (carrier.equals(prevCarrier)) score += 35.0;
                    prevCarrier = carrier;
                }
            }
            // Also check wrap-around carrier seam from Match 6 -> first match containing weakestId
            Long firstWeakCarrier = candidate.stream()
                    .filter(ms -> ms.contains(weakestId))
                    .map(ms -> ms.partnerOf(weakestId))
                    .findFirst().orElse(null);
            if (prevCarrier != null && prevCarrier.equals(firstWeakCarrier)) {
                score += 20.0;
            }

            if (score < bestScore - EPS) {
                bestScore = score;
                bestCycle = candidate;
            }
        }
        return bestCycle;
    }

    // -------------------------------------------------------------------------
    // N = 8: Loop 6 matches (equal every 2 matches)
    //        Standard 4-4: R1 Balanced (Top4, Bot4) -> R2 Balanced swap -> R3 Mix
    //        Auto-switches to general 3-round optimal search when roster is skewed (5+3, 3+5...)
    //        Vòng 2+ rotates R3 Mix pairs when an alternate <= 0.95 Mix exists.
    // -------------------------------------------------------------------------

    private List<MatchSpec> buildCycle8(
            List<Long> ids,
            Map<Long, Double> ratings,
            int cycleIndex,
            boolean isFlatPool,
            Map<String, Integer> historicalPartners,
            Long prevCarrierOfWeakest
    ) {
        Long weakestId = ids.get(7);

        // Try standard 4-4 Golden Cycle first
        List<MatchSpec> std = buildStandardCycle8(
                ids, ratings, cycleIndex, isFlatPool, historicalPartners, weakestId, prevCarrierOfWeakest
        );
        double stdMaxDiff = std.stream().mapToDouble(m -> m.teamDiff(ratings)).max().orElse(0.0);
        if (stdMaxDiff <= PREFERRED_DIFF_CAP + EPS && !isFlatPool) {
            return std;
        }

        // Skewed cluster (e.g., 5 strong + 3 weak) or flat pool -> search general 3 complementary rounds
        List<MatchSpec> general = buildGeneralCycle8(
                ids, ratings, cycleIndex, isFlatPool, historicalPartners, weakestId, prevCarrierOfWeakest
        );
        double genMaxDiff = general.stream().mapToDouble(m -> m.teamDiff(ratings)).max().orElse(0.0);

        if (isFlatPool) {
            return general;
        }
        // Prefer general skewed cycle whenever it fixes a >0.95 cap breach in standard 4-4
        if (genMaxDiff < stdMaxDiff - 0.05) {
            return general;
        }
        return std;
    }

    private List<MatchSpec> buildStandardCycle8(
            List<Long> ids,
            Map<Long, Double> ratings,
            int cycleIndex,
            boolean isFlatPool,
            Map<String, Integer> historicalPartners,
            Long weakestId,
            Long prevCarrierOfWeakest
    ) {
        Long t1 = ids.get(0), t2 = ids.get(1), t3 = ids.get(2), t4 = ids.get(3);
        Long b1 = ids.get(4), b2 = ids.get(5), b3 = ids.get(6), b4 = ids.get(7);

        // Round 1: Balanced Top 4 + Balanced Bot 4
        MatchSpec m1 = new MatchSpec(t1, t4, t2, t3);
        MatchSpec m2 = new MatchSpec(b1, b4, b2, b3);

        // Round 2: Balanced partner swap (fallback to R1 split only if swap blows past cap while R1 didn't)
        MatchSpec m3Swap = new MatchSpec(t1, t3, t2, t4);
        MatchSpec m3 = (m3Swap.teamDiff(ratings) <= PREFERRED_DIFF_CAP + EPS
                || m1.teamDiff(ratings) > PREFERRED_DIFF_CAP + EPS) ? m3Swap : m1;

        MatchSpec m4Swap = new MatchSpec(b1, b3, b2, b4);
        MatchSpec m4 = (m4Swap.teamDiff(ratings) <= PREFERRED_DIFF_CAP + EPS
                || m2.teamDiff(ratings) > PREFERRED_DIFF_CAP + EPS) ? m4Swap : m2;

        Map<String, Integer> usedPartners = new HashMap<>();
        for (MatchSpec m : List.of(m1, m2, m3, m4)) {
            usedPartners.merge(m.pairKeyA(), 1, Integer::sum);
            usedPartners.merge(m.pairKeyB(), 1, Integer::sum);
        }

        // Round 3: Search all 18 complementary (2 Top + 2 Bot) pairs x 9 team splits = 162 candidates
        int[][] topPairs = {{0, 1}, {0, 2}, {0, 3}}; // Complement is automatically the other 2 Top players
        int[][] botPairs = {{4, 5}, {4, 6}, {4, 7}, {5, 6}, {5, 7}, {6, 7}};

        double minR3MaxDiff = Double.MAX_VALUE;
        for (int[] tp : topPairs) {
            int[] tpComp = complementOfTwo(tp, 0, 4);
            for (int[] bp : botPairs) {
                int[] bpComp = complementOfTwo(bp, 4, 8);
                double d1 = minSplitDiff(ids.get(tp[0]), ids.get(tp[1]), ids.get(bp[0]), ids.get(bp[1]), ratings);
                double d2 = minSplitDiff(ids.get(tpComp[0]), ids.get(tpComp[1]), ids.get(bpComp[0]), ids.get(bpComp[1]), ratings);
                minR3MaxDiff = Math.min(minR3MaxDiff, Math.max(d1, d2));
            }
        }
        double r3Cap = minR3MaxDiff <= PREFERRED_DIFF_CAP + EPS
                ? PREFERRED_DIFF_CAP
                : minR3MaxDiff + FALLBACK_DIFF_MARGIN;

        MatchSpec bestM5 = null, bestM6 = null;
        double bestScore = Double.MAX_VALUE;
        Long r2WeakCarrier = m4.contains(weakestId) ? m4.partnerOf(weakestId) : null;

        for (int[] tp : topPairs) {
            int[] tpComp = complementOfTwo(tp, 0, 4);
            for (int[] bp : botPairs) {
                int[] bpComp = complementOfTwo(bp, 4, 8);
                List<MatchSpec> s5List = allThreeSplits(ids.get(tp[0]), ids.get(tp[1]), ids.get(bp[0]), ids.get(bp[1]));
                List<MatchSpec> s6List = allThreeSplits(ids.get(tpComp[0]), ids.get(tpComp[1]), ids.get(bpComp[0]), ids.get(bpComp[1]));

                for (MatchSpec cand5 : s5List) {
                    for (MatchSpec cand6 : s6List) {
                        // Prefer putting the #1 player (or weakest player) in M5 cleanly
                        MatchSpec first = cand5.contains(t1) ? cand5 : cand6;
                        MatchSpec second = cand5.contains(t1) ? cand6 : cand5;

                        double d5 = first.teamDiff(ratings);
                        double d6 = second.teamDiff(ratings);
                        double score = 0.0;
                        if (d5 > r3Cap + EPS) score += 500.0 + (d5 - r3Cap) * 200.0;
                        if (d6 > r3Cap + EPS) score += 500.0 + (d6 - r3Cap) * 200.0;

                        // Prefer Top+Bot mixed partners (each team has 1 Top + 1 Bot) in R3
                        boolean firstMixed = isTopBotMixed(first, ids);
                        boolean secondMixed = isTopBotMixed(second, ids);
                        if (!firstMixed) score += 20.0;
                        if (!secondMixed) score += 20.0;

                        // Zero partner repeats vs R1 & R2
                        score += (usedPartners.getOrDefault(first.pairKeyA(), 0)
                                + usedPartners.getOrDefault(first.pairKeyB(), 0)
                                + usedPartners.getOrDefault(second.pairKeyA(), 0)
                                + usedPartners.getOrDefault(second.pairKeyB(), 0)) * 120.0;

                        // Don't let the same player carry #8 right after M4
                        Long r3WeakCarrier = first.contains(weakestId)
                                ? first.partnerOf(weakestId) : second.partnerOf(weakestId);
                        if (r3WeakCarrier != null && r3WeakCarrier.equals(r2WeakCarrier)) {
                            score += 40.0;
                        }

                        // Vòng 2+: gently rotate to an alternate <= 0.95 Mix pairing (e.g. Bảo+Ly vs N.Bình+Chúp)
                        if (cycleIndex > 0 && historicalPartners != null) {
                            int hist = historicalPartners.getOrDefault(first.pairKeyA(), 0)
                                    + historicalPartners.getOrDefault(first.pairKeyB(), 0)
                                    + historicalPartners.getOrDefault(second.pairKeyA(), 0)
                                    + historicalPartners.getOrDefault(second.pairKeyB(), 0);
                            score += hist * 3.5;
                            if (r3WeakCarrier != null && r3WeakCarrier.equals(prevCarrierOfWeakest)) {
                                score += 6.0;
                            }
                        }

                        score += (d5 + d6) * (isFlatPool ? 0.2 : 6.0);
                        score += Math.max(d5, d6) * 2.0;

                        if (score < bestScore - EPS) {
                            bestScore = score;
                            bestM5 = first;
                            bestM6 = second;
                        }
                    }
                }
            }
        }
        return List.of(m1, m2, m3, m4, bestM5, bestM6);
    }

    /**
     * General 3-round (6-match) builder for skewed 8-player rosters (e.g., 5 strong + 3 weak,
     * 3 strong + 5 weak, or flat equal-rating pools). Every round splits all 8 players into
     * 2 disjoint matches so play counts stay equal after every 2 matches.
     */
    private List<MatchSpec> buildGeneralCycle8(
            List<Long> ids,
            Map<Long, Double> ratings,
            int cycleIndex,
            boolean isFlatPool,
            Map<String, Integer> historicalPartners,
            Long weakestId,
            Long prevCarrierOfWeakest
    ) {
        // Generate all 35 ways to split 8 players into two disjoint foursomes (fixing player 0 in first group)
        List<int[][]> splits35 = new ArrayList<>(35);
        for (int a = 1; a <= 7; a++) {
            for (int b = a + 1; b <= 7; b++) {
                for (int c = b + 1; c <= 7; c++) {
                    int[] g1 = {0, a, b, c};
                    int[] g2 = new int[4];
                    int gi = 0;
                    for (int i = 1; i <= 7; i++) {
                        if (i != a && i != b && i != c) g2[gi++] = i;
                    }
                    splits35.add(new int[][]{g1, g2});
                }
            }
        }

        // Compute best achievable maxDiff across all 35 splits
        double bestPossibleRoundMaxDiff = Double.MAX_VALUE;
        for (int[][] sp : splits35) {
            double d1 = minSplitDiff(ids.get(sp[0][0]), ids.get(sp[0][1]), ids.get(sp[0][2]), ids.get(sp[0][3]), ratings);
            double d2 = minSplitDiff(ids.get(sp[1][0]), ids.get(sp[1][1]), ids.get(sp[1][2]), ids.get(sp[1][3]), ratings);
            bestPossibleRoundMaxDiff = Math.min(bestPossibleRoundMaxDiff, Math.max(d1, d2));
        }
        double activeCap = bestPossibleRoundMaxDiff <= PREFERRED_DIFF_CAP + EPS
                ? PREFERRED_DIFF_CAP
                : bestPossibleRoundMaxDiff + FALLBACK_DIFF_MARGIN;

        List<MatchSpec> result = new ArrayList<>(6);
        Map<String, Integer> localPartners = new HashMap<>();
        Map<String, Integer> localFoursomes = new HashMap<>();
        Map<Long, Integer> carrierCounts = new HashMap<>();
        Long prevCarrier = prevCarrierOfWeakest;

        for (int round = 0; round < 3; round++) {
            MatchSpec bestA = null, bestB = null;
            double bestScore = Double.MAX_VALUE;

            for (int[][] sp : splits35) {
                List<MatchSpec> listA = allThreeSplits(ids.get(sp[0][0]), ids.get(sp[0][1]), ids.get(sp[0][2]), ids.get(sp[0][3]));
                List<MatchSpec> listB = allThreeSplits(ids.get(sp[1][0]), ids.get(sp[1][1]), ids.get(sp[1][2]), ids.get(sp[1][3]));

                for (MatchSpec mA : listA) {
                    for (MatchSpec mB : listB) {
                        double dA = mA.teamDiff(ratings);
                        double dB = mB.teamDiff(ratings);
                        double score = 0.0;

                        if (dA > activeCap + EPS) score += 500.0 + (dA - activeCap) * 200.0;
                        if (dB > activeCap + EPS) score += 500.0 + (dB - activeCap) * 200.0;

                        score += (dA + dB) * (isFlatPool ? 0.2 : 8.0);
                        score += Math.max(dA, dB) * (isFlatPool ? 0.1 : 3.0);

                        // Avoid repeating partners & foursomes inside the cycle
                        score += (localPartners.getOrDefault(mA.pairKeyA(), 0)
                                + localPartners.getOrDefault(mA.pairKeyB(), 0)
                                + localPartners.getOrDefault(mB.pairKeyA(), 0)
                                + localPartners.getOrDefault(mB.pairKeyB(), 0)) * 90.0;
                        score += (localFoursomes.getOrDefault(mA.foursomeKey(), 0)
                                + localFoursomes.getOrDefault(mB.foursomeKey(), 0)) * 18.0;

                        // Rotate who carries weakest player #8 across the 3 rounds
                        Long carrier = mA.contains(weakestId) ? mA.partnerOf(weakestId) : mB.partnerOf(weakestId);
                        if (carrier != null) {
                            score += carrierCounts.getOrDefault(carrier, 0) * 55.0;
                            if (carrier.equals(prevCarrier)) score += 35.0;
                        }

                        // Round 0 & 1 prefer tighter rating spread; Round 2 welcomes mix; Vòng 2+ adds variety
                        if (round < 2 && !isFlatPool) {
                            score += (mA.ratingSpread(ratings) + mB.ratingSpread(ratings)) * 1.2;
                        }
                        if ((cycleIndex > 0 || isFlatPool) && historicalPartners != null) {
                            score += (historicalPartners.getOrDefault(mA.pairKeyA(), 0)
                                    + historicalPartners.getOrDefault(mA.pairKeyB(), 0)
                                    + historicalPartners.getOrDefault(mB.pairKeyA(), 0)
                                    + historicalPartners.getOrDefault(mB.pairKeyB(), 0)) * (isFlatPool ? 10.0 : 2.0);
                        }

                        if (score < bestScore - EPS) {
                            bestScore = score;
                            bestA = mA;
                            bestB = mB;
                        }
                    }
                }
            }

            // Order tighter spread first within the round
            if (bestB.ratingSpread(ratings) < bestA.ratingSpread(ratings) - EPS) {
                MatchSpec tmp = bestA; bestA = bestB; bestB = tmp;
            }
            result.add(bestA);
            result.add(bestB);

            for (MatchSpec m : List.of(bestA, bestB)) {
                localPartners.merge(m.pairKeyA(), 1, Integer::sum);
                localPartners.merge(m.pairKeyB(), 1, Integer::sum);
                localFoursomes.merge(m.foursomeKey(), 1, Integer::sum);
                if (m.contains(weakestId)) {
                    Long c = m.partnerOf(weakestId);
                    carrierCounts.merge(c, 1, Integer::sum);
                    prevCarrier = c;
                }
            }
        }
        return result;
    }

    // -------------------------------------------------------------------------
    // N = 9: Loop 9 matches (each plays 4, rests 5)
    //        Primary: Cyclic {0, 2, 4, 7} mod 9 -> GUARANTEES maxConsecutivePlay = 1
    //                 and maxConsecutiveRest = 2 for ALL 9 players across loop seam!
    //        Fallback: Skewed 5+4 / 4+5 (3xTop4 + 4x(2+2 Mix) + 2xBot4) when a cliff
    //                  breaks <= 0.95 in the cyclic pattern.
    // -------------------------------------------------------------------------

    private List<MatchSpec> buildCycle9(
            List<Long> ids,
            Map<Long, Double> ratings,
            boolean isFlatPool,
            Map<String, Integer> historicalPartners,
            Long prevCarrierOfWeakest
    ) {
        Long weakestId = ids.get(8);
        List<MatchSpec> cyclic = buildCyclicCycle9(ids, ratings, isFlatPool, historicalPartners, weakestId, prevCarrierOfWeakest);
        double cyclicMaxDiff = cyclic.stream().mapToDouble(m -> m.teamDiff(ratings)).max().orElse(0.0);
        if (cyclicMaxDiff <= PREFERRED_DIFF_CAP + EPS || isFlatPool) {
            return cyclic;
        }

        // Check skewed 5+4 or 4+5 cluster schedule (3x4 + 4x(2+2) + 2x4)
        List<MatchSpec> skewed54 = buildSkewedCycle9(ids, ratings, true, historicalPartners, weakestId, prevCarrierOfWeakest);
        List<MatchSpec> skewed45 = buildSkewedCycle9(ids, ratings, false, historicalPartners, weakestId, prevCarrierOfWeakest);
        double max54 = skewed54.stream().mapToDouble(m -> m.teamDiff(ratings)).max().orElse(Double.MAX_VALUE);
        double max45 = skewed45.stream().mapToDouble(m -> m.teamDiff(ratings)).max().orElse(Double.MAX_VALUE);

        List<MatchSpec> bestSkewed = max54 <= max45 ? skewed54 : skewed45;
        double bestSkewedMax = Math.min(max54, max45);
        return bestSkewedMax < cyclicMaxDiff - 0.05 ? bestSkewed : cyclic;
    }

    private List<MatchSpec> buildCyclicCycle9(
            List<Long> ids,
            Map<Long, Double> ratings,
            boolean isFlatPool,
            Map<String, Integer> historicalPartners,
            Long weakestId,
            Long prevCarrierOfWeakest
    ) {
        // Pattern {0, 2, 4, 7} mod 9 -> Match 0 contains slots {0, 2, 5, 7};
        // Match 1 contains {1, 3, 6, 8} (completely disjoint!).
        int[][] masks = buildCyclicMasks(9, new int[]{0, 2, 4, 7});
        int[] topSlots = masks[0]; // 4 slots in Match 0
        int[] botSlots = masks[1]; // 4 disjoint slots in Match 1
        // Find the 1 bridge slot not in Match 0 and not in Match 1
        int bridgeSlot = 0;
        Set<Integer> used = new HashSet<>();
        for (int s : topSlots) used.add(s);
        for (int s : botSlots) used.add(s);
        for (int s = 0; s < 9; s++) {
            if (!used.contains(s)) { bridgeSlot = s; break; }
        }

        // Assign Top 4 (#0..#3) to topSlots (4! = 24), Mid #4 to bridgeSlot, Bot 4 (#5..#8) to botSlots (4! = 24)
        // Total = 24 * 24 = 576 structured placements (< 2ms), keeping Match 0 = Top 4 and Match 1 = Bot 4!
        List<int[]> topPerms = new ArrayList<>(24);
        generatePermutationsFromIndex(new int[]{0, 1, 2, 3}, 0, topPerms);
        List<int[]> botPerms = new ArrayList<>(24);
        generatePermutationsFromIndex(new int[]{5, 6, 7, 8}, 0, botPerms);

        // Compute global achievable cap across the 576 placements
        double minPossibleMaxDiff = Double.MAX_VALUE;
        for (int[] tp : topPerms) {
            for (int[] bp : botPerms) {
                int[] slotToPlayer = buildSlotMap9(topSlots, botSlots, bridgeSlot, tp, bp, 4);
                double worst = 0.0;
                for (int m = 0; m < 9; m++) {
                    double md = minSplitDiff(
                            ids.get(slotToPlayer[masks[m][0]]), ids.get(slotToPlayer[masks[m][1]]),
                            ids.get(slotToPlayer[masks[m][2]]), ids.get(slotToPlayer[masks[m][3]]), ratings
                    );
                    worst = Math.max(worst, md);
                }
                minPossibleMaxDiff = Math.min(minPossibleMaxDiff, worst);
            }
        }
        double activeCap = minPossibleMaxDiff <= PREFERRED_DIFF_CAP + EPS
                ? PREFERRED_DIFF_CAP
                : minPossibleMaxDiff + FALLBACK_DIFF_MARGIN;

        List<MatchSpec> bestCycle = null;
        double bestScore = Double.MAX_VALUE;

        for (int[] tp : topPerms) {
            for (int[] bp : botPerms) {
                int[] slotToPlayer = buildSlotMap9(topSlots, botSlots, bridgeSlot, tp, bp, 4);

                List<MatchSpec> candidate = new ArrayList<>(9);
                Map<String, Integer> localPartners = new HashMap<>();
                Map<Long, Integer> carrierCounts = new HashMap<>();
                Long prevCarrier = prevCarrierOfWeakest;
                double score = 0.0;

                for (int m = 0; m < 9; m++) {
                    Long i0 = ids.get(slotToPlayer[masks[m][0]]);
                    Long i1 = ids.get(slotToPlayer[masks[m][1]]);
                    Long i2 = ids.get(slotToPlayer[masks[m][2]]);
                    Long i3 = ids.get(slotToPlayer[masks[m][3]]);
                    MatchSpec picked = pickBestSplitForCycle(
                            i0, i1, i2, i3, ratings, activeCap, localPartners, historicalPartners,
                            carrierCounts, weakestId, prevCarrier, isFlatPool
                    );
                    candidate.add(picked);

                    double d = picked.teamDiff(ratings);
                    if (d > activeCap + EPS) score += 400.0 + (d - activeCap) * 200.0;
                    score += d * (isFlatPool ? 0.2 : 8.0);

                    int repA = localPartners.merge(picked.pairKeyA(), 1, Integer::sum) - 1;
                    int repB = localPartners.merge(picked.pairKeyB(), 1, Integer::sum) - 1;
                    score += (repA + repB) * 65.0;

                    if (picked.contains(weakestId)) {
                        Long carrier = picked.partnerOf(weakestId);
                        int cc = carrierCounts.merge(carrier, 1, Integer::sum);
                        if (cc > 1) score += (cc - 1) * 50.0;
                        if (carrier.equals(prevCarrier)) score += 35.0;
                        prevCarrier = carrier;
                    }
                }
                Long firstWeakCarrier = candidate.stream()
                        .filter(ms -> ms.contains(weakestId))
                        .map(ms -> ms.partnerOf(weakestId))
                        .findFirst().orElse(null);
                if (prevCarrier != null && prevCarrier.equals(firstWeakCarrier)) {
                    score += 20.0;
                }

                if (score < bestScore - EPS) {
                    bestScore = score;
                    bestCycle = candidate;
                }
            }
        }
        return bestCycle;
    }

    private int[] buildSlotMap9(int[] topSlots, int[] botSlots, int bridgeSlot, int[] tp, int[] bp, int bridgePlayer) {
        int[] map = new int[9];
        for (int i = 0; i < 4; i++) map[topSlots[i]] = tp[i];
        for (int i = 0; i < 4; i++) map[botSlots[i]] = bp[i];
        map[bridgeSlot] = bridgePlayer;
        return map;
    }

    /**
     * Skewed 9-player cycle (5 strong + 4 weak, or 4 strong + 5 weak) where EVERY match is either
     * 4-from-group-of-5, 4-from-group-of-4, or 2+2 Mix, so zero matches fall into 1-strong-vs-3-weak!
     * Ordered circularly so no player exceeds 2 consecutive plays or 2 consecutive rests.
     */
    private List<MatchSpec> buildSkewedCycle9(
            List<Long> ids,
            Map<Long, Double> ratings,
            boolean fiveStrongFourWeak,
            Map<String, Integer> historicalPartners,
            Long weakestId,
            Long prevCarrierOfWeakest
    ) {
        // Group A has 5 players (indices a0..a4), Group B has 4 players (indices b0..b3)
        List<Long> g5 = fiveStrongFourWeak ? ids.subList(0, 5) : ids.subList(4, 9);
        List<Long> g4 = fiveStrongFourWeak ? ids.subList(5, 9) : ids.subList(0, 4);

        // 3 matches of 4 from g5 (each player appears 2 or 3 times: a0,a1,a2 appear twice; a3,a4 appear 3 times)
        // + 4 Mix matches of (2 from g5 + 2 from g4) (a0,a1,a2 appear twice in Mix; a3,a4 appear once in Mix -> all 5 in g5 = 4 total!)
        // + 2 matches of all 4 from g4 (each in g4 appears twice in g4 + twice in Mix = 4 total!)
        List<List<Long>> foursomes = List.of(
                List.of(g5.get(0), g5.get(2), g5.get(3), g5.get(4)), // 0: G5 #1 (rests a1)
                List.of(g4.get(0), g4.get(1), g4.get(2), g4.get(3)), // 1: G4 #1
                List.of(g5.get(0), g5.get(1), g4.get(0), g4.get(3)), // 2: Mix #1
                List.of(g5.get(1), g5.get(2), g5.get(3), g5.get(4)), // 3: G5 #2 (rests a0)
                List.of(g5.get(0), g5.get(3), g4.get(1), g4.get(2)), // 4: Mix #2
                List.of(g5.get(1), g5.get(4), g4.get(0), g4.get(2)), // 5: Mix #3
                List.of(g5.get(0), g5.get(1), g5.get(3), g5.get(4)), // 6: G5 #3 (rests a2) -> wait check counts!
                List.of(g4.get(0), g4.get(1), g4.get(2), g4.get(3)), // 7: G4 #2
                List.of(g5.get(2), g5.get(3), g4.get(1), g4.get(3))  // 8: Mix #4
        );
        // Verify exact counts of g5:
        // Let's construct exact 4-per-player foursomes cleanly:
        // g5 in G5-matches (3 matches = 12 slots -> rests are a0, a1, a2 => a0:2, a1:2, a2:2, a3:3, a4:3)
        // g5 in Mix-matches (4 matches = 8 slots -> need a0:2, a1:2, a2:2, a3:1, a4:1!)
        // g4 in G4-matches (2 matches = 8 slots -> each b0..b3:2)
        // g4 in Mix-matches (4 matches = 8 slots -> each b0..b3:2)
        foursomes = List.of(
                List.of(g5.get(1), g5.get(2), g5.get(3), g5.get(4)), // 0: G5 (rest a0)
                List.of(g4.get(0), g4.get(1), g4.get(2), g4.get(3)), // 1: G4 #1
                List.of(g5.get(0), g5.get(1), g4.get(0), g4.get(3)), // 2: Mix #1 (a0,a1 + b0,b3)
                List.of(g5.get(0), g5.get(2), g5.get(3), g5.get(4)), // 3: G5 (rest a1)
                List.of(g5.get(2), g5.get(3), g4.get(1), g4.get(2)), // 4: Mix #2 (a2,a3 + b1,b2)
                List.of(g5.get(0), g5.get(1), g5.get(3), g5.get(4)), // 5: G5 (rest a2)
                List.of(g5.get(2), g5.get(4), g4.get(0), g4.get(2)), // 6: Mix #3 (a2,a4 + b0,b2)
                List.of(g4.get(0), g4.get(1), g4.get(2), g4.get(3)), // 7: G4 #2
                List.of(g5.get(0), g5.get(1), g4.get(1), g4.get(3))  // 8: Mix #4 (a0,a1 + b1,b3)
        );
        // Check counts:
        // a0: 2,3,5,8 (4! maxConsecPlay=2, maxConsecRest=2!)
        // a1: 0,2,5,8 (4! maxConsecPlay=2, maxConsecRest=2!)
        // a2: 0,3,4,6 (4! maxConsecPlay=2, maxConsecRest=2!)
        // a3: 0,3,4,5 (4! wait 3,4,5 is 3 in a row -> swap 4 & 6 or reorder!)
        // Reorder cleanly to keep maxConsecPlay <= 2 and maxConsecRest <= 2 for ALL 9 players:
        foursomes = List.of(
                List.of(g5.get(1), g5.get(2), g5.get(3), g5.get(4)), // 0: G5 (rest a0)
                List.of(g4.get(0), g4.get(1), g4.get(2), g4.get(3)), // 1: G4 #1
                List.of(g5.get(0), g5.get(2), g4.get(0), g4.get(3)), // 2: Mix #1 (a0,a2 + b0,b3)
                List.of(g5.get(0), g5.get(1), g5.get(3), g5.get(4)), // 3: G5 (rest a2)
                List.of(g5.get(2), g5.get(4), g4.get(1), g4.get(2)), // 4: Mix #2 (a2,a4 + b1,b2)
                List.of(g5.get(0), g5.get(1), g4.get(0), g4.get(2)), // 5: Mix #3 (a0,a1 + b0,b2)
                List.of(g5.get(0), g5.get(2), g5.get(3), g5.get(4)), // 6: G5 (rest a1)
                List.of(g4.get(0), g4.get(1), g4.get(2), g4.get(3)), // 7: G4 #2
                List.of(g5.get(1), g5.get(3), g4.get(1), g4.get(3))  // 8: Mix #4 (a1,a3 + b1,b3)
        );
        // Verify all 9 players on circle 0..8:
        // a0: 2,3,5,6 -> maxPlay=2, maxRest=2 (7,8,0,1 -> wait 7,8,0,1 is 4 rest -> swap #0 and #6? No, 8->0->1 is 3 rest)
        // Let's optimize circular order directly on these 9 foursomes by rotating/swapping pairs — instant!
        List<List<Long>> ordered = optimizeCircularOrder(foursomes, ids);

        // Compute best splits for the 9 ordered foursomes
        double worstMin = ordered.stream()
                .mapToDouble(f -> minSplitDiff(f.get(0), f.get(1), f.get(2), f.get(3), ratings))
                .max().orElse(0.0);
        double activeCap = worstMin <= PREFERRED_DIFF_CAP + EPS ? PREFERRED_DIFF_CAP : worstMin + FALLBACK_DIFF_MARGIN;

        List<MatchSpec> result = new ArrayList<>(9);
        Map<String, Integer> localPartners = new HashMap<>();
        Map<Long, Integer> carrierCounts = new HashMap<>();
        Long prevCarrier = prevCarrierOfWeakest;

        for (List<Long> f : ordered) {
            MatchSpec picked = pickBestSplitForCycle(
                    f.get(0), f.get(1), f.get(2), f.get(3), ratings, activeCap,
                    localPartners, historicalPartners, carrierCounts, weakestId, prevCarrier, false
            );
            result.add(picked);
            localPartners.merge(picked.pairKeyA(), 1, Integer::sum);
            localPartners.merge(picked.pairKeyB(), 1, Integer::sum);
            if (picked.contains(weakestId)) {
                Long c = picked.partnerOf(weakestId);
                carrierCounts.merge(c, 1, Integer::sum);
                prevCarrier = c;
            }
        }
        return result;
    }

    // -------------------------------------------------------------------------
    // N = 10: Loop 5 matches (each plays 2, rests 3)
    //         Order: Top1 -> Bot1 -> Mix -> Top2 -> Bot2 (minimizes cold bench!)
    //         Vòng 2+ swaps restTopA/restTopB and restBotA/restBotB so no one
    //         repeats the 3-match wait gap across consecutive cycles.
    // -------------------------------------------------------------------------

    private List<MatchSpec> buildCycle10(
            List<Long> ids,
            Map<Long, Double> ratings,
            int cycleIndex,
            boolean isFlatPool,
            Long prevCarrierOfWeakest
    ) {
        // Default resting pairs: Top = {#2 rests Top1, #1 rests Top2}, Bot = {#10 rests Bot1, #9 rests Bot2}
        // Swap resting order on odd cycleIndex to rotate the 2 players who get the 3-match rest gap!
        int[][] topPairs = {{1, 0}, {0, 2}, {1, 2}, {0, 3}, {2, 3}, {3, 4}, {0, 4}, {1, 4}, {2, 4}, {1, 3}};
        int[][] botPairs = {{9, 8}, {9, 7}, {8, 7}, {9, 6}, {8, 6}, {7, 6}, {9, 5}, {8, 5}, {7, 5}, {6, 5}};

        Long weakestId = ids.get(9);
        List<MatchSpec> bestCycle = null;
        double bestScore = Double.MAX_VALUE;

        // First find minimum achievable maxDiff across all 100 (topRestPair, botRestPair) choices
        double minPossibleMaxDiff = Double.MAX_VALUE;
        for (int[] tp : topPairs) {
            for (int[] bp : botPairs) {
                List<Long> top1 = fourExcluding(ids, 0, 5, tp[0]);
                List<Long> top2 = fourExcluding(ids, 0, 5, tp[1]);
                List<Long> bot1 = fourExcluding(ids, 5, 10, bp[0]);
                List<Long> bot2 = fourExcluding(ids, 5, 10, bp[1]);
                double d1 = minSplitDiff(top1.get(0), top1.get(1), top1.get(2), top1.get(3), ratings);
                double d2 = minSplitDiff(bot1.get(0), bot1.get(1), bot1.get(2), bot1.get(3), ratings);
                double d3 = minSplitDiff(ids.get(tp[0]), ids.get(tp[1]), ids.get(bp[0]), ids.get(bp[1]), ratings);
                double d4 = minSplitDiff(top2.get(0), top2.get(1), top2.get(2), top2.get(3), ratings);
                double d5 = minSplitDiff(bot2.get(0), bot2.get(1), bot2.get(2), bot2.get(3), ratings);
                double worst = Math.max(Math.max(Math.max(d1, d2), Math.max(d3, d4)), d5);
                minPossibleMaxDiff = Math.min(minPossibleMaxDiff, worst);
            }
        }
        double activeCap = minPossibleMaxDiff <= PREFERRED_DIFF_CAP + EPS
                ? PREFERRED_DIFF_CAP
                : minPossibleMaxDiff + FALLBACK_DIFF_MARGIN;

        for (int ti = 0; ti < topPairs.length; ti++) {
            for (int bi = 0; bi < botPairs.length; bi++) {
                int restTopA = (cycleIndex % 2 == 0) ? topPairs[ti][0] : topPairs[ti][1];
                int restTopB = (cycleIndex % 2 == 0) ? topPairs[ti][1] : topPairs[ti][0];
                int restBotA = (cycleIndex % 2 == 0) ? botPairs[bi][0] : botPairs[bi][1];
                int restBotB = (cycleIndex % 2 == 0) ? botPairs[bi][1] : botPairs[bi][0];

                List<Long> top1 = fourExcluding(ids, 0, 5, restTopA);
                List<Long> bot1 = fourExcluding(ids, 5, 10, restBotA);
                List<Long> mix = List.of(ids.get(restTopA), ids.get(restTopB), ids.get(restBotA), ids.get(restBotB));
                List<Long> top2 = fourExcluding(ids, 0, 5, restTopB);
                List<Long> bot2 = fourExcluding(ids, 5, 10, restBotB);

                Map<String, Integer> localPartners = new HashMap<>();
                Map<Long, Integer> carrierCounts = new HashMap<>();
                Long prevCarrier = prevCarrierOfWeakest;

                // Order: Top1 -> Bot1 -> Mix -> Top2 -> Bot2
                List<List<Long>> seq = List.of(top1, bot1, mix, top2, bot2);
                List<MatchSpec> cand = new ArrayList<>(5);
                double score = (ti == 0 && bi == 0 && !isFlatPool) ? -1.5 : 0.0; // Prefer canonical {#1,#2} & {#9,#10} Mix

                for (List<Long> f : seq) {
                    MatchSpec picked = pickBestSplitForCycle(
                            f.get(0), f.get(1), f.get(2), f.get(3), ratings, activeCap,
                            localPartners, null, carrierCounts, weakestId, prevCarrier, isFlatPool
                    );
                    cand.add(picked);
                    double d = picked.teamDiff(ratings);
                    if (d > activeCap + EPS) score += 400.0 + (d - activeCap) * 200.0;
                    score += d * (isFlatPool ? 0.2 : 8.0);
                    int repA = localPartners.merge(picked.pairKeyA(), 1, Integer::sum) - 1;
                    int repB = localPartners.merge(picked.pairKeyB(), 1, Integer::sum) - 1;
                    score += (repA + repB) * 70.0;
                    if (picked.contains(weakestId)) {
                        Long c = picked.partnerOf(weakestId);
                        int cc = carrierCounts.merge(c, 1, Integer::sum);
                        if (cc > 1) score += 50.0;
                        if (c.equals(prevCarrier)) score += 30.0;
                        prevCarrier = c;
                    }
                }

                if (score < bestScore - EPS) {
                    bestScore = score;
                    bestCycle = cand;
                }
            }
        }
        return bestCycle;
    }

    // -------------------------------------------------------------------------
    // Alignment Bridge & Smart Phase Rotation (Nhóm 2)
    // -------------------------------------------------------------------------

    private MatchSpec buildAlignmentBridgeMatch(
            List<PlayerCandidate> sorted,
            Map<Long, Double> ratings,
            Map<Long, Integer> effMap,
            Map<Long, Long> lastPlayedMap,
            Set<Long> playingSet,
            Map<String, Integer> partnerCounts,
            Long weakestId,
            Long prevCarrierOfWeakest,
            boolean isFlatPool
    ) {
        // Pick the 4 players with lowest effectiveMatches; tie-break by NOT currently playing, then longest idle
        List<PlayerCandidate> ordered = new ArrayList<>(sorted);
        ordered.sort(Comparator
                .comparingInt((PlayerCandidate c) -> effMap.getOrDefault(c.playerId(), 0))
                .thenComparingInt(c -> playingSet.contains(c.playerId()) ? 1 : 0)
                .thenComparingLong(c -> lastPlayedMap.getOrDefault(c.playerId(), 0L)));

        List<Long> four = ordered.subList(0, 4).stream().map(PlayerCandidate::playerId).toList();
        double minD = minSplitDiff(four.get(0), four.get(1), four.get(2), four.get(3), ratings);
        double cap = sorted.size() <= 5 ? Double.MAX_VALUE
                : (minD <= PREFERRED_DIFF_CAP + EPS ? PREFERRED_DIFF_CAP : minD + FALLBACK_DIFF_MARGIN);

        return pickBestSplitForCycle(
                four.get(0), four.get(1), four.get(2), four.get(3),
                ratings, cap, partnerCounts, null, Map.of(), weakestId, prevCarrierOfWeakest, isFlatPool
        );
    }

    private int pickBestCycleRotation(
            List<MatchSpec> cycle,
            Map<Long, Integer> effMap,
            Map<Long, Long> lastPlayedMap,
            Set<Long> playingSet,
            Long weakestId,
            Long prevCarrierOfWeakest,
            boolean freshSessionStart
    ) {
        int minEff = effMap.values().stream().mapToInt(Integer::intValue).min().orElse(0);
        int maxEff = effMap.values().stream().mapToInt(Integer::intValue).max().orElse(0);

        // Fresh session start with everyone tied: keep canonical index 0 (Top 4 Balanced first!)
        if (freshSessionStart && minEff == maxEff) {
            return 0;
        }

        int bestIdx = 0;
        double bestScore = Double.MAX_VALUE;

        for (int k = 0; k < cycle.size(); k++) {
            MatchSpec first = cycle.get(k);
            double score = 0.0;

            int effSum = 0;
            int playingOverlap = 0;
            long lastPlayedSum = 0L;
            for (Long pid : first.players()) {
                effSum += effMap.getOrDefault(pid, 0);
                if (playingSet.contains(pid)) playingOverlap++;
                lastPlayedSum += lastPlayedMap.getOrDefault(pid, 0L);
            }

            // Primary: pick players with the lowest effective matches
            score += effSum * 1000.0;
            // Secondary: avoid overlapping with players currently on court
            score += playingOverlap * 150.0;
            // Tertiary: avoid repeating same carrier of weakest player across seam
            if (prevCarrierOfWeakest != null && first.contains(weakestId)
                    && prevCarrierOfWeakest.equals(first.partnerOf(weakestId))) {
                score += 40.0;
            }
            // Tie-break: prefer players who have waited longer, then canonical order k
            score += (lastPlayedSum / 1e12) + k * 0.01;

            if (score < bestScore - EPS) {
                bestScore = score;
                bestIdx = k;
            }
        }
        return bestIdx;
    }

    // -------------------------------------------------------------------------
    // Shared Low-Level Helpers
    // -------------------------------------------------------------------------

    private List<PlayerCandidate> sortByRatingDeterministic(List<PlayerCandidate> pool, long sessionSeed) {
        List<PlayerCandidate> sorted = new ArrayList<>(pool);
        sorted.sort((a, b) -> {
            int cmp = Double.compare(b.rating(), a.rating());
            if (Math.abs(a.rating() - b.rating()) > 1e-6) return cmp;
            return Long.compare(mixHash(sessionSeed, a.playerId()), mixHash(sessionSeed, b.playerId()));
        });
        return sorted;
    }

    private MatchSpec pickBestSplitForCycle(
            Long p0, Long p1, Long p2, Long p3,
            Map<Long, Double> ratings,
            double activeCap,
            Map<String, Integer> localPartners,
            Map<String, Integer> historicalPartners,
            Map<Long, Integer> carrierCounts,
            Long weakestId,
            Long prevCarrierOfWeakest,
            boolean isFlatPool
    ) {
        List<MatchSpec> splits = allThreeSplits(p0, p1, p2, p3);
        MatchSpec best = splits.get(0);
        double bestScore = Double.MAX_VALUE;

        for (MatchSpec ms : splits) {
            double d = ms.teamDiff(ratings);
            double score = 0.0;
            if (d > activeCap + EPS) score += 500.0 + (d - activeCap) * 200.0;
            score += d * (isFlatPool ? 0.2 : 10.0);

            if (localPartners != null) {
                score += (localPartners.getOrDefault(ms.pairKeyA(), 0)
                        + localPartners.getOrDefault(ms.pairKeyB(), 0)) * 75.0;
            }
            if (historicalPartners != null) {
                score += (historicalPartners.getOrDefault(ms.pairKeyA(), 0)
                        + historicalPartners.getOrDefault(ms.pairKeyB(), 0)) * (isFlatPool ? 12.0 : 1.5);
            }
            if (weakestId != null && ms.contains(weakestId)) {
                Long carrier = ms.partnerOf(weakestId);
                if (carrierCounts != null) {
                    score += carrierCounts.getOrDefault(carrier, 0) * 50.0;
                }
                if (carrier.equals(prevCarrierOfWeakest)) {
                    score += 35.0;
                }
            }
            if (score < bestScore - EPS) {
                bestScore = score;
                best = ms;
            }
        }
        return best;
    }

    private List<MatchSpec> allThreeSplits(Long a, Long b, Long c, Long d) {
        return List.of(
                new MatchSpec(a, d, b, c),
                new MatchSpec(a, c, b, d),
                new MatchSpec(a, b, c, d)
        );
    }

    private double minSplitDiff(Long a, Long b, Long c, Long d, Map<Long, Double> ratings) {
        double ra = ratings.getOrDefault(a, 3.0);
        double rb = ratings.getOrDefault(b, 3.0);
        double rc = ratings.getOrDefault(c, 3.0);
        double rd = ratings.getOrDefault(d, 3.0);
        double d1 = Math.abs((ra + rd) - (rb + rc));
        double d2 = Math.abs((ra + rc) - (rb + rd));
        double d3 = Math.abs((ra + rb) - (rc + rd));
        return Math.min(d1, Math.min(d2, d3));
    }

    private boolean isTopBotMixed(MatchSpec ms, List<Long> ids) {
        Set<Long> top = new HashSet<>(ids.subList(0, 4));
        return (top.contains(ms.a1()) != top.contains(ms.a2()))
                && (top.contains(ms.b1()) != top.contains(ms.b2()));
    }

    private int[] complementOfTwo(int[] pair, int startIncl, int endExcl) {
        int[] res = new int[2];
        int idx = 0;
        for (int i = startIncl; i < endExcl; i++) {
            if (i != pair[0] && i != pair[1]) res[idx++] = i;
        }
        return res;
    }

    private List<Long> fourExcluding(List<Long> ids, int startIncl, int endExcl, int excludeIdx) {
        List<Long> res = new ArrayList<>(4);
        for (int i = startIncl; i < endExcl; i++) {
            if (i != excludeIdx) res.add(ids.get(i));
        }
        return res;
    }

    private int[][] buildCyclicMasks(int n, int[] offsets) {
        int[][] masks = new int[n][offsets.length];
        for (int m = 0; m < n; m++) {
            int idx = 0;
            for (int i = 0; i < n; i++) {
                int diff = (m - i + n) % n;
                for (int off : offsets) {
                    if (diff == off) {
                        masks[m][idx++] = i;
                        break;
                    }
                }
            }
        }
        return masks;
    }

    private int findTightestSpreadMatch(
            int[][] masks, int[] perm, List<Long> ids, Map<Long, Double> ratings, Long weakestId
    ) {
        int best = 0;
        double bestScore = Double.MAX_VALUE;
        for (int m = 0; m < masks.length; m++) {
            double maxR = -1, minR = 99;
            boolean hasWeakest = false;
            for (int k = 0; k < 4; k++) {
                Long pid = ids.get(perm[masks[m][k]]);
                if (pid.equals(weakestId)) hasWeakest = true;
                double r = ratings.getOrDefault(pid, 3.0);
                maxR = Math.max(maxR, r);
                minR = Math.min(minR, r);
            }
            double sc = (hasWeakest ? 10.0 : 0.0) + (maxR - minR);
            if (sc < bestScore - EPS) {
                bestScore = sc;
                best = m;
            }
        }
        return best;
    }

    /**
     * Local-search circular ordering minimizing max consecutive plays & rests on a closed cycle.
     */
    private List<List<Long>> optimizeCircularOrder(List<List<Long>> foursomes, List<Long> allIds) {
        List<List<Long>> best = new ArrayList<>(foursomes);
        double bestPenalty = circularStreakPenalty(best, allIds);
        boolean improved = true;
        int guard = 0;
        while (improved && guard++ < 50) {
            improved = false;
            for (int i = 1; i < best.size(); i++) {
                for (int j = i + 1; j < best.size(); j++) {
                    Collections.swap(best, i, j);
                    double pen = circularStreakPenalty(best, allIds);
                    if (pen < bestPenalty - EPS) {
                        bestPenalty = pen;
                        improved = true;
                    } else {
                        Collections.swap(best, i, j);
                    }
                }
            }
        }
        return best;
    }

    private double circularStreakPenalty(List<List<Long>> order, List<Long> allIds) {
        int m = order.size();
        double penalty = 0.0;
        for (Long pid : allIds) {
            int maxPlay = 0, maxRest = 0;
            int curPlay = 0, curRest = 0;
            // Scan twice around the circle to capture wrap-around streaks cleanly
            for (int step = 0; step < 2 * m; step++) {
                boolean plays = order.get(step % m).contains(pid);
                if (plays) {
                    curPlay++;
                    curRest = 0;
                    maxPlay = Math.max(maxPlay, curPlay);
                } else {
                    curRest++;
                    curPlay = 0;
                    maxRest = Math.max(maxRest, curRest);
                }
            }
            if (maxPlay > 2) penalty += (maxPlay - 2) * 100.0;
            if (maxRest > 2) penalty += (maxRest - 2) * 80.0;
            penalty += maxPlay * 1.5 + maxRest * 1.0;
        }
        return penalty;
    }

    private void generatePermutationsFromIndex(int[] arr, int start, List<int[]> out) {
        if (start == arr.length) {
            out.add(arr.clone());
            return;
        }
        for (int i = start; i < arr.length; i++) {
            swap(arr, start, i);
            generatePermutationsFromIndex(arr, start + 1, out);
            swap(arr, start, i);
        }
    }

    private void swap(int[] arr, int i, int j) {
        int tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    }

    private static long mixHash(long seed, long id) {
        long h = seed * 0x9E3779B97F4A7C15L ^ id * 0xBF58476D1CE4E5B9L;
        h ^= (h >>> 30);
        h *= 0xBF58476D1CE4E5B9L;
        h ^= (h >>> 27);
        h *= 0x94D049BB133111EBL;
        return h ^ (h >>> 31);
    }

    public static String pairKey(Long p1, Long p2) {
        return p1 < p2 ? p1 + "-" + p2 : p2 + "-" + p1;
    }

    public static String foursomeKey(Long a1, Long a2, Long b1, Long b2) {
        long[] ids = {a1, a2, b1, b2};
        Arrays.sort(ids);
        return ids[0] + "-" + ids[1] + "-" + ids[2] + "-" + ids[3];
    }
}
