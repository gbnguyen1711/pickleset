package com.pickleset.repository;

import com.pickleset.domain.Court;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

/**
 * Data access layer for {@link Court} entities belonging to a session,
 * ordered consistently by {@code displayOrder} for UI rendering and pairing.
 */
public interface CourtRepository extends JpaRepository<Court, Long> {
    List<Court> findBySessionIdOrderByDisplayOrderAsc(Long sessionId);
}
