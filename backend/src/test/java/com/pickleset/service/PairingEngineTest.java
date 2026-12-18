package com.pickleset.service;

import org.junit.jupiter.api.Test;

import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Exhaustive unit tests for the single-court Golden Cycle + Infinite Loop {@link PairingEngine}
 * covering all club sizes (4-10 players) on the real club benchmark roster plus worst-case edge cases.
 */
class PairingEngineTest {

    private final PairingEngine engine = new PairingEngine();

    // Real club benchmark roster (#1 strongest -> #10 weakest)
    // 1: Bảo 3.60, 2: Nam Bình 3.45, 3: Phương Bình 3.40, 4: Viên Minh 3.10,
    // 5: Quân 2.85, 6: Hoàng 2.55, 7: Kiên Bi 2.55, 8: Đạt 2.55, 9: Ly 2.35, 10: Chúp 2.10
    private static final double[] REAL_10 = {3.60, 3.45, 3.40, 3.10, 2.85, 2.55, 2.55, 2.55, 2.35, 2.10};

    private List<PairingEngine.PlayerCandidate> candidatesFromRatings(double... ratings) {
        List<PairingEngine.PlayerCandidate> list = new ArrayList<>();
        for (int i = 0; i < ratings.length; i++) {
            list.add(new PairingEngine.PlayerCandidate((long) (i + 1), ratings[i], 0, 0L));
        }
        return list;
    }

    private Map<Long, Double> ratingMap(List<PairingEngine.PlayerCandidate> list) {
        Map<Long, Double> map = new HashMap<>();
        for (var c : list) map.put(c.playerId(), c.rating());
        return map;
    }

    private double matchDiff(PairingEngine.GeneratedMatch m, Map<Long, Double> r) {
        double a = r.get(m.teamAP1Id()) + r.get(m.teamAP2Id());
        double b = r.get(m.teamBP1Id()) + r.get(m.teamBP2Id());
        return Math.abs(a - b);
    }

    private Map<Long, Integer> countPlays(List<PairingEngine.GeneratedMatch> matches, List<PairingEngine.PlayerCandidate> pool) {
        Map<Long, Integer> counts = new HashMap<>();
        for (var p : pool) counts.put(p.playerId(), 0);
        for (var m : matches) {
            counts.merge(m.teamAP1Id(), 1, Integer::sum);
            counts.merge(m.teamAP2Id(), 1, Integer::sum);
            counts.merge(m.teamBP1Id(), 1, Integer::sum);
            counts.merge(m.teamBP2Id(), 1, Integer::sum);
        }
        return counts;
    }

    private void assertCircularStreaks(
            List<PairingEngine.GeneratedMatch> cycle,
            List<PairingEngine.PlayerCandidate> pool,
            int maxAllowedPlay,
            int maxAllowedRest
    ) {
        int m = cycle.size();
        for (var p : pool) {
            Long pid = p.playerId();
            int curPlay = 0, curRest = 0, maxPlay = 0, maxRest = 0;
            for (int step = 0; step < 2 * m; step++) {
                var gm = cycle.get(step % m);
                boolean plays = pid.equals(gm.teamAP1Id()) || pid.equals(gm.teamAP2Id())
                        || pid.equals(gm.teamBP1Id()) || pid.equals(gm.teamBP2Id());
                if (plays) {
                    curPlay++; curRest = 0;
                    maxPlay = Math.max(maxPlay, curPlay);
                } else {
                    curRest++; curPlay = 0;
                    maxRest = Math.max(maxRest, curRest);
                }
            }
            assertTrue(maxPlay <= maxAllowedPlay,
                    "Player " + pid + " exceeded maxPlay=" + maxAllowedPlay + " (got " + maxPlay + ")");
            assertTrue(maxRest <= maxAllowedRest,
                    "Player " + pid + " exceeded maxRest=" + maxAllowedRest + " (got " + maxRest + ")");
        }
    }

    @Test
    void cycle4PlayersLoopsCleanlyAndBalancesTeams() {
        var pool = candidatesFromRatings(3.60, 3.45, 3.40, 3.10);
        var r = ratingMap(pool);
        var cycle = engine.generateCycleQueue(pool, 1L, 1, 0, 100L, Set.of(), Map.of(), null);

        assertTrue(cycle.size() == 2 || cycle.size() == 3);
        assertEquals(0.15, matchDiff(cycle.get(0), r), 0.01);
        for (var m : cycle) {
            assertTrue(matchDiff(m, r) <= 0.95 + 1e-6);
        }
    }

    @Test
    void cycle5PlayersStyle5BRotatesRestsAndCarriersForWeakest() {
        // Bảo 3.60, N.Bình 3.45, P.Bình 3.40, V.Minh 3.10, Chúp 2.10
        var pool = candidatesFromRatings(3.60, 3.45, 3.40, 3.10, 2.10);
        var r = ratingMap(pool);
        var cycle = engine.generateCycleQueue(pool, 1L, 1, 0, 101L, Set.of(), Map.of(), null);

        assertEquals(5, cycle.size());
        // Match 1 rests #5 (Chúp) -> Top 4 Balanced (0.15 diff)
        assertEquals(0.15, matchDiff(cycle.get(0), r), 0.01);

        var counts = countPlays(cycle, pool);
        counts.values().forEach(c -> assertEquals(4, c, "Every player must play exactly 4/5 matches"));

        // Verify Chúp (#5) is not carried by the same partner in consecutive matches
        Long prevCarrier = null;
        Set<Long> distinctCarriers = new HashSet<>();
        for (var m : cycle) {
            Long carrier = findPartner(m, 5L);
            if (carrier != null) {
                assertNotEquals(prevCarrier, carrier, "Same player carried #5 two matches in a row");
                distinctCarriers.add(carrier);
                prevCarrier = carrier;
            }
        }
        assertTrue(distinctCarriers.size() >= 3, "Expected >= 3 distinct carriers for #5, got " + distinctCarriers);
    }

    @Test
    void cycle6PlayersMatchesUserExactGoldenCycle() {
        // Bảo 3.60, N.Bình 3.45, P.Bình 3.40, V.Minh 3.10, Hoàng 2.55, Chúp 2.10
        var pool = candidatesFromRatings(3.60, 3.45, 3.40, 3.10, 2.55, 2.10);
        var r = ratingMap(pool);
        var cycle = engine.generateCycleQueue(pool, 1L, 1, 0, 102L, Set.of(), Map.of(), null);

        assertEquals(3, cycle.size());
        var counts = countPlays(cycle, pool);
        counts.values().forEach(c -> assertEquals(2, c, "Every player must play exactly 2/3 matches"));

        // Zero partner repeats inside the 3-match cycle & all diffs <= 0.45
        Set<String> pairs = new HashSet<>();
        for (var m : cycle) {
            assertTrue(matchDiff(m, r) <= 0.45 + 1e-6, "Diff too high: " + matchDiff(m, r));
            assertTrue(pairs.add(PairingEngine.pairKey(m.teamAP1Id(), m.teamAP2Id())), "Repeated partner in 6p cycle");
            assertTrue(pairs.add(PairingEngine.pairKey(m.teamBP1Id(), m.teamBP2Id())), "Repeated partner in 6p cycle");
        }
        // Match 1 must be Top 4 Balanced (diff 0.15)
        assertEquals(0.15, matchDiff(cycle.get(0), r), 0.01);
        // Play 2, rest 1 rhythm across loop seam!
        assertCircularStreaks(cycle, pool, 2, 1);
    }

    @Test
    void cycle7PlayersGuaranteesCircularStreaksBalanceAndZeroPartnerRepeats() {
        // Bảo 3.60, N.Bình 3.45, P.Bình 3.40, V.Minh 3.10, Quân 2.85, Đạt 2.55, Chúp 2.10
        var pool = candidatesFromRatings(3.60, 3.45, 3.40, 3.10, 2.85, 2.55, 2.10);
        var r = ratingMap(pool);
        var cycle = engine.generateCycleQueue(pool, 1L, 1, 0, 103L, Set.of(), Map.of(), null);

        assertEquals(7, cycle.size());
        countPlays(cycle, pool).values().forEach(c -> assertEquals(4, c, "Every player plays 4/7"));

        Set<String> pairs = new HashSet<>();
        for (var m : cycle) {
            assertTrue(matchDiff(m, r) <= 0.95 + 1e-6, "7p diff exceeded 0.95: " + matchDiff(m, r));
            assertTrue(pairs.add(PairingEngine.pairKey(m.teamAP1Id(), m.teamAP2Id())), "Partner repeat in 7p");
            assertTrue(pairs.add(PairingEngine.pairKey(m.teamBP1Id(), m.teamBP2Id())), "Partner repeat in 7p");
        }
        // Cyclic {0,1,3,5} guarantees max 2 consecutive play & max 1 consecutive rest around the circle!
        assertCircularStreaks(cycle, pool, 2, 1);
    }

    @Test
    void cycle8PlayersMatchesGoldenCycleAndRotatesMixOnCycle2() {
        // Bảo 3.60, N.Bình 3.45, P.Bình 3.40, V.Minh 3.10, Hoàng 2.55, Kiên Bi 2.55, Ly 2.35, Chúp 2.10
        var pool = candidatesFromRatings(3.60, 3.45, 3.40, 3.10, 2.55, 2.55, 2.35, 2.10);
        var r = ratingMap(pool);
        var cycle1 = engine.generateCycleQueue(pool, 1L, 1, 0, 104L, Set.of(), Map.of(), null);

        assertEquals(6, cycle1.size());
        countPlays(cycle1, pool).values().forEach(c -> assertEquals(3, c, "Every player plays 3/6"));

        // Equal after every 2 matches!
        countPlays(cycle1.subList(0, 2), pool).values().forEach(c -> assertEquals(1, c));
        countPlays(cycle1.subList(0, 4), pool).values().forEach(c -> assertEquals(2, c));

        Set<String> pairs1 = new HashSet<>();
        Map<String, Integer> hist = new HashMap<>();
        for (var m : cycle1) {
            assertTrue(matchDiff(m, r) <= 0.50 + 1e-6, "8p diff exceeded 0.50: " + matchDiff(m, r));
            String kA = PairingEngine.pairKey(m.teamAP1Id(), m.teamAP2Id());
            String kB = PairingEngine.pairKey(m.teamBP1Id(), m.teamBP2Id());
            assertTrue(pairs1.add(kA), "Partner repeat in 8p cycle 1");
            assertTrue(pairs1.add(kB), "Partner repeat in 8p cycle 1");
            hist.merge(kA, 1, Integer::sum);
            hist.merge(kB, 1, Integer::sum);
        }

        // Cycle 2 keeps all diffs <= 0.95 and introduces fresh Mix pairings in Round 3!
        var cycle2 = engine.generateCycleQueue(pool, 1L, 7, 1, 104L, Set.of(), hist, findPartner(cycle1.get(5), 8L));
        assertEquals(6, cycle2.size());
        for (var m : cycle2) {
            assertTrue(matchDiff(m, r) <= 0.95 + 1e-6);
        }
        Set<String> r3Pairs1 = Set.of(
                PairingEngine.pairKey(cycle1.get(4).teamAP1Id(), cycle1.get(4).teamAP2Id()),
                PairingEngine.pairKey(cycle1.get(4).teamBP1Id(), cycle1.get(4).teamBP2Id())
        );
        Set<String> r3Pairs2 = Set.of(
                PairingEngine.pairKey(cycle2.get(4).teamAP1Id(), cycle2.get(4).teamAP2Id()),
                PairingEngine.pairKey(cycle2.get(4).teamBP1Id(), cycle2.get(4).teamBP2Id())
        );
        assertNotEquals(r3Pairs1, r3Pairs2, "Vòng 2 should rotate Mix pairings when clean alternatives exist");
    }

    @Test
    void cycle9PlayersGuaranteesMax1ConsecutivePlayMax2RestAndZeroPartnerRepeats() {
        // 9 real club players (dropping Ly): Bảo..Đạt + Chúp
        var pool = candidatesFromRatings(3.60, 3.45, 3.40, 3.10, 2.85, 2.55, 2.55, 2.55, 2.10);
        var r = ratingMap(pool);
        var cycle = engine.generateCycleQueue(pool, 1L, 1, 0, 105L, Set.of(), Map.of(), null);

        assertEquals(9, cycle.size());
        countPlays(cycle, pool).values().forEach(c -> assertEquals(4, c, "Every player plays 4/9"));

        Set<String> pairs = new HashSet<>();
        for (var m : cycle) {
            assertTrue(matchDiff(m, r) <= 0.95 + 1e-6, "9p diff exceeded 0.95: " + matchDiff(m, r));
            assertTrue(pairs.add(PairingEngine.pairKey(m.teamAP1Id(), m.teamAP2Id())), "Partner repeat in 9p");
            assertTrue(pairs.add(PairingEngine.pairKey(m.teamBP1Id(), m.teamBP2Id())), "Partner repeat in 9p");
        }
        // Cyclic {0,2,4,7} mod 9 guarantees max 1 consecutive play & max 2 consecutive rest across loop seam!
        assertCircularStreaks(cycle, pool, 1, 2);
    }

    @Test
    void cycle10PlayersLoops5MatchesWithMixInMiddleAndEqualPlayCounts() {
        var pool = candidatesFromRatings(REAL_10);
        var r = ratingMap(pool);
        var cycle1 = engine.generateCycleQueue(pool, 1L, 1, 0, 106L, Set.of(), Map.of(), null);

        assertEquals(5, cycle1.size());
        countPlays(cycle1, pool).values().forEach(c -> assertEquals(2, c, "Every player plays 2/5"));

        Set<String> pairs = new HashSet<>();
        for (var m : cycle1) {
            assertTrue(matchDiff(m, r) <= 0.95 + 1e-6, "10p diff exceeded 0.95: " + matchDiff(m, r));
            assertTrue(pairs.add(PairingEngine.pairKey(m.teamAP1Id(), m.teamAP2Id())), "Partner repeat in 10p");
            assertTrue(pairs.add(PairingEngine.pairKey(m.teamBP1Id(), m.teamBP2Id())), "Partner repeat in 10p");
        }
        // Mix match is placed at index 2 (M3) to minimize cold-bench streaks
        var m3 = cycle1.get(2);
        List<Long> m3Ids = List.of(m3.teamAP1Id(), m3.teamAP2Id(), m3.teamBP1Id(), m3.teamBP2Id());
        long topCountInM3 = m3Ids.stream().filter(id -> id <= 5L).count();
        assertEquals(2, topCountInM3, "M3 should be the 2 Top + 2 Bot Mix match");
    }

    @Test
    void worstCaseSkewedClustersAndExtremeOutliersHandledGracefully() {
        // 1. Skewed 8 players: 5 strong (3.6..3.1) + 3 weak (2.3..2.1) -> auto-adapts to keep all <= 0.95
        var skewed8 = candidatesFromRatings(3.60, 3.50, 3.40, 3.30, 3.10, 2.30, 2.20, 2.10);
        var r8 = ratingMap(skewed8);
        var c8 = engine.generateCycleQueue(skewed8, 1L, 1, 0, 200L, Set.of(), Map.of(), null);
        assertEquals(6, c8.size());
        for (var m : c8) {
            assertTrue(matchDiff(m, r8) <= 0.95 + 1e-6, "Skewed 5+3 should stay <= 0.95, got " + matchDiff(m, r8));
        }

        // 2. Hard cliff 9 players: 5 x 3.60 + 4 x 2.10 -> skewed 9 builder keeps ALL 9 matches at 0.00 diff!
        var cliff9 = candidatesFromRatings(3.60, 3.60, 3.60, 3.60, 3.60, 2.10, 2.10, 2.10, 2.10);
        var r9 = ratingMap(cliff9);
        var c9 = engine.generateCycleQueue(cliff9, 1L, 1, 0, 201L, Set.of(), Map.of(), null);
        assertEquals(9, c9.size());
        countPlays(c9, cliff9).values().forEach(c -> assertEquals(4, c));
        for (var m : c9) {
            assertEquals(0.0, matchDiff(m, r9), 0.01, "Cliff 5+4 should achieve 0.00 diff on every match");
        }

        // 3. Flat equal-rating pool (8 x 3.00) -> 0 partner repeats, deterministic for same seed
        var flat8 = candidatesFromRatings(3.0, 3.0, 3.0, 3.0, 3.0, 3.0, 3.0, 3.0);
        var cFlatA = engine.generateCycleQueue(flat8, 1L, 1, 0, 300L, Set.of(), Map.of(), null);
        var cFlatB = engine.generateCycleQueue(flat8, 1L, 1, 0, 300L, Set.of(), Map.of(), null);
        assertEquals(cFlatA, cFlatB, "Equal-rating shuffle must be deterministic for the same sessionSeed");
        Set<String> flatPairs = new HashSet<>();
        for (var m : cFlatA) {
            assertTrue(flatPairs.add(PairingEngine.pairKey(m.teamAP1Id(), m.teamAP2Id())));
            assertTrue(flatPairs.add(PairingEngine.pairKey(m.teamBP1Id(), m.teamBP2Id())));
        }

        // 4. Fewer than 4 players returns empty cleanly
        var underFour = candidatesFromRatings(3.0, 3.2, 3.4);
        assertTrue(engine.generateCycleQueue(underFour, 1L, 1, 0, 400L, Set.of(), Map.of(), null).isEmpty());
    }

    private Long findPartner(PairingEngine.GeneratedMatch m, Long pid) {
        if (m.teamAP1Id().equals(pid)) return m.teamAP2Id();
        if (m.teamAP2Id().equals(pid)) return m.teamAP1Id();
        if (m.teamBP1Id().equals(pid)) return m.teamBP2Id();
        if (m.teamBP2Id().equals(pid)) return m.teamBP1Id();
        return null;
    }
}
