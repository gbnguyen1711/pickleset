package com.pickleset.repository;

import com.pickleset.domain.Club;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

/**
 * Data access layer for {@link Club} entities, supporting slug lookups,
 * batch retrieval of user-administered clubs, and paginated admin searches.
 */
public interface ClubRepository extends JpaRepository<Club, Long> {
    Optional<Club> findByPublicSlug(String publicSlug);
    List<Club> findByIdInOrderByCreatedAtDesc(List<Long> ids);

    @Query("""
            SELECT c FROM Club c
            WHERE (:search IS NULL OR :search = ''
                   OR LOWER(c.name) LIKE LOWER(CONCAT('%', :search, '%'))
                   OR LOWER(c.publicSlug) LIKE LOWER(CONCAT('%', :search, '%'))
                   OR EXISTS (
                       SELECT 1 FROM User u
                       WHERE u.id = c.ownerId
                         AND (LOWER(u.email) LIKE LOWER(CONCAT('%', :search, '%'))
                              OR LOWER(u.displayName) LIKE LOWER(CONCAT('%', :search, '%')))
                   ))
            ORDER BY c.createdAt DESC, c.id DESC
            """)
    Page<Club> searchAdminClubs(@Param("search") String search, Pageable pageable);
}
