package com.pickleset.repository;

import com.pickleset.domain.Enums;
import com.pickleset.domain.Match;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.util.List;

/**
 * Data access layer for {@link Match} entities, providing ordered session history,
 * per-court queue lookups, and player-scoped match queries for safe roster deletion.
 */
public interface MatchRepository extends JpaRepository<Match, Long> {
    List<Match> findBySessionIdOrderByRoundOrderAscIdAsc(Long sessionId);
    List<Match> findBySessionIdAndStatus(Long sessionId, Enums.MatchStatus status);
    List<Match> findByCourtIdAndStatusOrderByRoundOrderAscIdAsc(Long courtId, Enums.MatchStatus status);
    void deleteBySessionIdAndStatus(Long sessionId, Enums.MatchStatus status);
    void deleteBySessionId(Long sessionId);
    long countByStatus(Enums.MatchStatus status);

    /** Checks whether a player appears in any team slot across all matches (used before deleting a player). */
    @Query("SELECT COUNT(m) > 0 FROM Match m WHERE m.teamAP1Id = :pid OR m.teamAP2Id = :pid OR m.teamBP1Id = :pid OR m.teamBP2Id = :pid")
    boolean existsAnyMatchForPlayer(@Param("pid") Long playerId);

    /** Bulk-deletes every match referencing the given player (used when force-deleting a club player). */
    @Modifying
    @Query("DELETE FROM Match m WHERE m.teamAP1Id = :pid OR m.teamAP2Id = :pid OR m.teamBP1Id = :pid OR m.teamBP2Id = :pid")
    void deleteAllMatchesInvolvingPlayer(@Param("pid") Long playerId);
}
