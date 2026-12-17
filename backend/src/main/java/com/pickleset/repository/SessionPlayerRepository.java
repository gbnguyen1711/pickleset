package com.pickleset.repository;

import com.pickleset.domain.SessionPlayer;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

/**
 * Data access layer for {@link SessionPlayer} participation records within a session.
 */
public interface SessionPlayerRepository extends JpaRepository<SessionPlayer, Long> {
    List<SessionPlayer> findBySessionId(Long sessionId);
    long countBySessionId(Long sessionId);
    Optional<SessionPlayer> findBySessionIdAndPlayerId(Long sessionId, Long playerId);
    List<SessionPlayer> findBySessionIdAndPlayerIdIn(Long sessionId, Collection<Long> playerIds);
    void deleteBySessionId(Long sessionId);
}
