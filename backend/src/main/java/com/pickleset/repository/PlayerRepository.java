package com.pickleset.repository;

import com.pickleset.domain.Player;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.math.BigDecimal;
import java.util.Collection;
import java.util.List;

/**
 * Data access layer for club {@link Player} rosters and rating analytics.
 */
public interface PlayerRepository extends JpaRepository<Player, Long> {
    List<Player> findByClubIdOrderByNameAsc(Long clubId);
    List<Player> findByIdInAndClubId(List<Long> ids, Long clubId);

    long countByDuprRatingIsNotNull();
    long countByRecRatingLessThan(BigDecimal maxExclusive);
    long countByRecRatingGreaterThanEqualAndRecRatingLessThan(BigDecimal minInclusive, BigDecimal maxExclusive);
    long countByRecRatingGreaterThanEqualAndRecRatingLessThanEqual(BigDecimal minInclusive, BigDecimal maxInclusive);
    long countByRecRatingGreaterThan(BigDecimal minExclusive);
    List<Player> findTop20ByOrderByRecRatingDescNameAsc();

    @Query("SELECT p.clubId, COUNT(p) FROM Player p WHERE p.clubId IN :clubIds GROUP BY p.clubId")
    List<Object[]> countByClubIds(@Param("clubIds") Collection<Long> clubIds);
}
