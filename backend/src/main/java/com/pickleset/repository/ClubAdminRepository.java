package com.pickleset.repository;

import com.pickleset.domain.ClubAdmin;
import com.pickleset.domain.Enums;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

/**
 * Data access layer for {@link ClubAdmin} role assignments, used by authorization checks,
 * club management endpoints, and batch admin aggregations.
 */
public interface ClubAdminRepository extends JpaRepository<ClubAdmin, Long> {
    List<ClubAdmin> findByUserId(Long userId);
    List<ClubAdmin> findByClubId(Long clubId);
    Optional<ClubAdmin> findByClubIdAndUserId(Long clubId, Long userId);
    boolean existsByClubIdAndUserId(Long clubId, Long userId);

    @Query("SELECT ca.userId, COUNT(ca) FROM ClubAdmin ca WHERE ca.role = :role AND ca.userId IN :userIds GROUP BY ca.userId")
    List<Object[]> countByRoleForUsers(@Param("role") Enums.ClubRole role, @Param("userIds") Collection<Long> userIds);
}
