package com.pickleset.repository;

import com.pickleset.domain.Enums;
import com.pickleset.domain.Session;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

/**
 * Data access layer for {@link Session} entities, including row-level pessimistic locking
 * and admin overview/club aggregation queries.
 */
public interface SessionRepository extends JpaRepository<Session, Long> {
    /** Returns a club's sessions newest-first (with ID tie-breaker) for history listing and pruning. */
    List<Session> findByClubIdOrderByCreatedAtDescIdDesc(Long clubId);
    Optional<Session> findByPublicCode(String publicCode);
    long countByStatus(Enums.SessionStatus status);
    List<Session> findByCreatedAtGreaterThanEqual(Instant since);

    @Query("SELECT s.clubId, COUNT(s) FROM Session s WHERE s.clubId IN :clubIds GROUP BY s.clubId")
    List<Object[]> countByClubIds(@Param("clubIds") Collection<Long> clubIds);

    @Query("SELECT DISTINCT s.clubId FROM Session s WHERE s.clubId IN :clubIds AND s.status = :status")
    List<Long> findClubIdsByStatus(@Param("clubIds") Collection<Long> clubIds, @Param("status") Enums.SessionStatus status);

    /**
     * Acquires a database-level {@code SELECT ... FOR UPDATE} lock on the session row.
     * Prevents race conditions when multiple hosts/co-hosts simultaneously finish matches,
     * generate pairings, or mutate the session roster.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT s FROM Session s WHERE s.id = :id")
    Optional<Session> findByIdForUpdate(@Param("id") Long id);
}
