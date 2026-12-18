package com.pickleset.domain;

import jakarta.persistence.*;
import java.time.Instant;

/**
 * Represents a single-court pickleball club play session (4-10 players) hosted by a {@link Club}.
 * Holds session duration, target winning score (11 or 15), scheduled start time for >15-minute
 * late arrival badges, and a unique {@code publicCode} for read-only live spectator views.
 */
@Entity
@Table(name = "sessions")
public class Session {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "club_id", nullable = false)
    private Long clubId;

    @Column(nullable = false, length = 120)
    private String title;

    @Column(name = "duration_minutes", nullable = false)
    private int durationMinutes = 180;

    // Target winning points per game: 11 or 15
    @Column(name = "target_score", nullable = false)
    private int targetScore = 11;

    // Short random share code used by unauthenticated spectators via /api/public/sessions/{code}
    @Column(name = "public_code", nullable = false, unique = true, length = 32)
    private String publicCode;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Enums.SessionStatus status = Enums.SessionStatus.DRAFT;

    // Target court start time used to flag arrivals strictly > 15 minutes late (Vietnam timezone)
    @Column(name = "scheduled_start_at")
    private Instant scheduledStartAt;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();

    public Long getId() { return id; }
    public Long getClubId() { return clubId; }
    public void setClubId(Long clubId) { this.clubId = clubId; }
    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    public int getDurationMinutes() { return durationMinutes; }
    public void setDurationMinutes(int durationMinutes) { this.durationMinutes = durationMinutes; }
    public int getTargetScore() { return targetScore; }
    public void setTargetScore(int targetScore) { this.targetScore = targetScore; }
    public String getPublicCode() { return publicCode; }
    public void setPublicCode(String publicCode) { this.publicCode = publicCode; }
    public Enums.SessionStatus getStatus() { return status; }
    public void setStatus(Enums.SessionStatus status) { this.status = status; }
    public Instant getScheduledStartAt() { return scheduledStartAt; }
    public void setScheduledStartAt(Instant scheduledStartAt) { this.scheduledStartAt = scheduledStartAt; }
    public Instant getCreatedAt() { return createdAt; }
}
