package com.pickleset.service;

import com.pickleset.domain.Enums;
import org.junit.jupiter.api.Test;

import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class PairingEngineTest {

    private final PairingEngine engine = new PairingEngine();

    @Test
    void sharedPool16Players2Courts3HoursIsFairAndFollows7030Ratio() {
        List<PairingEngine.PlayerCandidate> players = new ArrayList<>();
        double[] ratings = {2.2, 2.5, 2.6, 2.8, 3.0, 3.0, 3.2, 3.25, 3.4, 3.5, 3.6, 3.75, 4.0, 4.1, 4.25, 4.5};
        for (int i = 0; i < 16; i++) {
            players.add(new PairingEngine.PlayerCandidate((long) (i + 1), ratings[i], 0, null));
        }

        List<PairingEngine.GeneratedMatch> matches = engine.generateSchedule(
                players,
                List.of(101L, 102L),
                Enums.CourtRotationMode.SHARED_POOL,
                180,
                70,
                1,
                Map.of(),
                Map.of()
        );

        assertFalse(matches.isEmpty());
        long balancedCount = matches.stream().filter(m -> m.matchType() == Enums.MatchType.BALANCED).count();
        double actualRatio = (double) balancedCount / matches.size();
        assertTrue(actualRatio >= 0.65 && actualRatio <= 0.75, "Expected ~70% balanced, got " + actualRatio);

        Map<Long, Integer> counts = new HashMap<>();
        for (PairingEngine.GeneratedMatch m : matches) {
            counts.merge(m.teamAP1Id(), 1, Integer::sum);
            counts.merge(m.teamAP2Id(), 1, Integer::sum);
            counts.merge(m.teamBP1Id(), 1, Integer::sum);
            counts.merge(m.teamBP2Id(), 1, Integer::sum);
        }
        int min = Collections.min(counts.values());
        int max = Collections.max(counts.values());
        assertTrue(max - min <= 1, "Match count spread should be <= 1, got min=" + min + ", max=" + max);
    }

    @Test
    void perCourtModeKeepsPlayersOnTheirAssignedCourt() {
        List<PairingEngine.PlayerCandidate> players = List.of(
                new PairingEngine.PlayerCandidate(1L, 3.0, 0, 10L),
                new PairingEngine.PlayerCandidate(2L, 3.1, 0, 10L),
                new PairingEngine.PlayerCandidate(3L, 3.2, 0, 10L),
                new PairingEngine.PlayerCandidate(4L, 3.3, 0, 10L),
                new PairingEngine.PlayerCandidate(5L, 4.0, 0, 20L),
                new PairingEngine.PlayerCandidate(6L, 4.1, 0, 20L),
                new PairingEngine.PlayerCandidate(7L, 4.2, 0, 20L),
                new PairingEngine.PlayerCandidate(8L, 4.3, 0, 20L)
        );

        List<PairingEngine.GeneratedMatch> matches = engine.generateSchedule(
                players,
                List.of(10L, 20L),
                Enums.CourtRotationMode.PER_COURT,
                60,
                70,
                1,
                Map.of(),
                Map.of()
        );

        assertFalse(matches.isEmpty());
        for (PairingEngine.GeneratedMatch m : matches) {
            if (m.courtId().equals(10L)) {
                assertTrue(Set.of(1L, 2L, 3L, 4L).containsAll(
                        List.of(m.teamAP1Id(), m.teamAP2Id(), m.teamBP1Id(), m.teamBP2Id())));
            } else {
                assertTrue(Set.of(5L, 6L, 7L, 8L).containsAll(
                        List.of(m.teamAP1Id(), m.teamAP2Id(), m.teamBP1Id(), m.teamBP2Id())));
            }
        }
    }

    @Test
    void fewerThanFourPlayersReturnsEmptySchedule() {
        List<PairingEngine.PlayerCandidate> players = List.of(
                new PairingEngine.PlayerCandidate(1L, 3.0, 0, null),
                new PairingEngine.PlayerCandidate(2L, 3.2, 0, null),
                new PairingEngine.PlayerCandidate(3L, 3.5, 0, null)
        );

        assertTrue(engine.generateSchedule(
                players, List.of(1L), Enums.CourtRotationMode.SHARED_POOL, 60, 70, 1, Map.of(), Map.of()
        ).isEmpty());
    }

    @Test
    void strictFairnessNeverSkipsOutlierRatings() {
        // Extreme rating outliers (2.0 & 5.0) mixed with a tight cluster around 3.3
        double[] ratings = {2.0, 2.1, 3.2, 3.25, 3.3, 3.3, 3.35, 3.4, 3.4, 4.9, 5.0};
        List<PairingEngine.PlayerCandidate> players = new ArrayList<>();
        for (int i = 0; i < ratings.length; i++) {
            players.add(new PairingEngine.PlayerCandidate((long) (i + 1), ratings[i], 0, null));
        }

        List<PairingEngine.GeneratedMatch> matches = engine.generateSchedule(
                players, List.of(1L, 2L), Enums.CourtRotationMode.SHARED_POOL, 240, 18, 70, 1, Map.of(), Map.of()
        );
        assertFalse(matches.isEmpty());

        Map<Long, Integer> counts = new HashMap<>();
        for (PairingEngine.PlayerCandidate p : players) counts.put(p.playerId(), 0);
        for (PairingEngine.GeneratedMatch m : matches) {
            counts.merge(m.teamAP1Id(), 1, Integer::sum);
            counts.merge(m.teamAP2Id(), 1, Integer::sum);
            counts.merge(m.teamBP1Id(), 1, Integer::sum);
            counts.merge(m.teamBP2Id(), 1, Integer::sum);
            int min = Collections.min(counts.values());
            int max = Collections.max(counts.values());
            assertTrue(max - min <= 1, "Strict fairness violated: min=" + min + ", max=" + max + ", counts=" + counts);
        }
    }
}
