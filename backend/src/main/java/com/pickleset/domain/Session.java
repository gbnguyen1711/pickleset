package com.pickleset.domain;

import jakarta.persistence.*;
import java.time.Instant;

/**
 * Represents a single pickleball play session hosted by a {@link Club}.
 * Holds configuration for court rotation, player capacity, and the balanced vs. mentor-mix
 * pairing ratio, plus a unique {@code publicCode} enabling read-only live spectator views.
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

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 24)
    private Enums.SessionMode mode = Enums.SessionMode.CLUB;

    @Enumerated(EnumType.STRING)
    @Column(name = "court_rotation_mode", nullable = false, length = 24)
    private Enums.CourtRotationMode courtRotationMode = Enums.CourtRotationMode.SHARED_POOL;

    @Column(name = "duration_minutes", nullable = false)
    private int durationMinutes = 180;

    // Target winning points per game: 11 (~18 min incl. water break) or 15 (~22 min incl. water break)
    @Column(name = "target_score", nullable = false)
    private int targetScore = 11;

    @Column(name = "minutes_per_match", nullable = false)
    private int minutesPerMatch = 18;

    // Soft target per court; hard session cap is enforced in SessionService as courtCount * 10
    @Column(name = "max_players_per_court", nullable = false)
    private int maxPlayersPerCourt = 8;

    // Percentage (0-100) of matches aimed to be BALANCED; the remainder are MENTOR_MIX (default 70/30)
    @Column(name = "balanced_ratio", nullable = false)
    private int balancedRatio = 70;

    // Short random share code used by unauthenticated spectators via /api/public/sessions/{code}
    @Column(name = "public_code", nullable = false, unique = true, length = 32)
    private String publicCode;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Enums.SessionStatus status = Enums.SessionStatus.DRAFT;

    // Target court start time used to flag arrivals > 20 minutes late
    @Column(name = "scheduled_start_at")
    private Instant scheduledStartAt;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();

    public Long getId() { return id; }
    public Long getClubId() { return clubId; }
    public void setClubId(Long clubId) { this.clubId = clubId; }
    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    public Enums.SessionMode getMode() { return mode; }
    public void setMode(Enums.SessionMode mode) { this.mode = mode; }
    public Enums.CourtRotationMode getCourtRotationMode() { return courtRotationMode; }
    public void setCourtRotationMode(Enums.CourtRotationMode courtRotationMode) { this.courtRotationMode = courtRotationMode; }
    public int getDurationMinutes() { return durationMinutes; }
    public void setDurationMinutes(int durationMinutes) { this.durationMinutes = durationMinutes; }
    public int getTargetScore() { return targetScore; }
    public void setTargetScore(int targetScore) { this.targetScore = targetScore; }
    public int getMinutesPerMatch() { return minutesPerMatch; }
    public void setMinutesPerMatch(int minutesPerMatch) { this.minutesPerMatch = minutesPerMatch; }
    public int getMaxPlayersPerCourt() { return maxPlayersPerCourt; }
    public void setMaxPlayersPerCourt(int maxPlayersPerCourt) { this.maxPlayersPerCourt = maxPlayersPerCourt; }
    public int getBalancedRatio() { return balancedRatio; }
    public void setBalancedRatio(int balancedRatio) { this.balancedRatio = balancedRatio; }
    public String getPublicCode() { return publicCode; }
    public void setPublicCode(String publicCode) { this.publicCode = publicCode; }
    public Enums.SessionStatus getStatus() { return status; }
    public void setStatus(Enums.SessionStatus status) { this.status = status; }
    public Instant getScheduledStartAt() { return scheduledStartAt; }
    public void setScheduledStartAt(Instant scheduledStartAt) { this.scheduledStartAt = scheduledStartAt; }
    public Instant getCreatedAt() { return createdAt; }
}
