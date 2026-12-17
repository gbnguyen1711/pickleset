package com.pickleset.repository;

import com.pickleset.domain.Enums;
import com.pickleset.domain.User;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * Data access layer for {@link User} accounts, supporting authentication lookups and
 * administrative search, filtering, and growth metrics.
 */
public interface UserRepository extends JpaRepository<User, Long> {
    Optional<User> findByEmailIgnoreCase(String email);
    boolean existsByEmailIgnoreCase(String email);
    long countByCreatedAtGreaterThanEqual(Instant since);
    long countBySystemRoleAndStatus(Enums.SystemRole systemRole, Enums.UserStatus status);
    List<User> findByCreatedAtGreaterThanEqual(Instant since);

    @Query("""
            SELECT u FROM User u
            WHERE (:search IS NULL OR :search = ''
                   OR LOWER(u.email) LIKE LOWER(CONCAT('%', :search, '%'))
                   OR LOWER(u.displayName) LIKE LOWER(CONCAT('%', :search, '%')))
              AND (:status IS NULL OR u.status = :status)
              AND (:role IS NULL OR u.systemRole = :role)
              AND (:tier IS NULL OR u.planTier = :tier)
            ORDER BY u.createdAt DESC, u.id DESC
            """)
    Page<User> searchAdminUsers(@Param("search") String search,
                                @Param("status") Enums.UserStatus status,
                                @Param("role") Enums.SystemRole role,
                                @Param("tier") Enums.PlanTier tier,
                                Pageable pageable);
}
