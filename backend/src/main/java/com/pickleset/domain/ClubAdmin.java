package com.pickleset.domain;

import jakarta.persistence.*;
import java.time.Instant;

/**
 * Join entity granting a {@link User} administrative privileges on a {@link Club}.
 * Supports two roles: {@code HOST} (full control including managing co-hosts and club settings)
 * and {@code CO_HOST} (operational control over rosters and live sessions).
 */
@Entity
@Table(name = "club_admins")
public class ClubAdmin {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "club_id", nullable = false)
    private Long clubId;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Enums.ClubRole role;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();

    public Long getId() { return id; }
    public Long getClubId() { return clubId; }
    public void setClubId(Long clubId) { this.clubId = clubId; }
    public Long getUserId() { return userId; }
    public void setUserId(Long userId) { this.userId = userId; }
    public Enums.ClubRole getRole() { return role; }
    public void setRole(Enums.ClubRole role) { this.role = role; }
    public Instant getCreatedAt() { return createdAt; }
}
