package com.pickleset.repository;

import com.pickleset.domain.Player;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.math.BigDecimal;
import java.util.Collection;
import java.util.List;

/**
 * Data access layer for club {@link Player} rosters, guest cleanup queries, and rating analytics.
 */
public interface PlayerRepository extends JpaRepository<Player, Long> {
    /** Lists regular club members first, followed by drop-in guests, each sorted alphabetically. */
    List<Player> findByClubIdOrderByGuestAscNameAsc(Long clubId);
    List<Player> findByIdInAndClubId(List<Long> ids, Long clubId);

    long countByGuestTrue();
    long countByDuprRatingIsNotNull();
    long countByRecRatingLessThan(BigDecimal maxExclusive);
    long countByRecRatingGreaterThanEqualAndRecRatingLessThan(BigDecimal minInclusive, BigDecimal maxExclusive);
    long countByRecRatingGreaterThanEqualAndRecRatingLessThanEqual(BigDecimal minInclusive, BigDecimal maxInclusive);
    long countByRecRatingGreaterThan(BigDecimal minExclusive);
    List<Player> findTop20ByOrderByRecRatingDescNameAsc();

    @Query("SELECT p.clubId, COUNT(p) FROM Player p WHERE p.clubId IN :clubIds GROUP BY p.clubId")
    List<Object[]> countByClubIds(@Param("clubIds") Collection<Long> clubIds);

    /**
     * Garbage-collects temporary guest players for a club once they are no longer referenced
     * by any {@code SessionPlayer} row or {@code Match} slot (e.g., after old sessions are pruned).
     */
    @Modifying
    @Query("""
        DELETE FROM Player p
        WHERE p.clubId = :clubId
          AND p.guest = true
          AND NOT EXISTS (SELECT 1 FROM SessionPlayer sp WHERE sp.playerId = p.id)
          AND NOT EXISTS (
              SELECT 1 FROM Match m
              WHERE m.teamAP1Id = p.id OR m.teamAP2Id = p.id OR m.teamBP1Id = p.id OR m.teamBP2Id = p.id
          )
        """)
    void deleteOrphanedGuestsByClubId(@Param("clubId") Long clubId);
}
