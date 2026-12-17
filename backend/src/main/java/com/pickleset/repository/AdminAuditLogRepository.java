package com.pickleset.repository;

import com.pickleset.domain.AdminAuditLog;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * Append-only repository for {@link AdminAuditLog}.
 * Intentionally avoids exposing custom update/delete queries to preserve audit trail immutability.
 */
public interface AdminAuditLogRepository extends JpaRepository<AdminAuditLog, Long> {

    @Query("""
            SELECT l FROM AdminAuditLog l
            WHERE (:action IS NULL OR :action = '' OR l.action = :action)
              AND (:actorEmail IS NULL OR :actorEmail = '' OR LOWER(l.actorEmail) LIKE LOWER(CONCAT('%', :actorEmail, '%')))
            ORDER BY l.createdAt DESC, l.id DESC
            """)
    Page<AdminAuditLog> searchLogs(@Param("action") String action,
                                   @Param("actorEmail") String actorEmail,
                                   Pageable pageable);
}
