package com.pickleset.domain;

import jakarta.persistence.*;
import java.time.Instant;

/**
 * Join entity tracking a {@link Player}'s live participation state within a {@link Session}.
 * Stores play-count fairness metrics ({@code matchesPlayed}, {@code fairnessOffset}, {@code lastPlayedAt})
 * and Vietnam-time check-in/check-out timestamps.
 */
@Entity
@Table(name = "session_players")
public class SessionPlayer {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "session_id", nullable = false)
    private Long sessionId;

    @Column(name = "player_id", nullable = false)
    private Long playerId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Enums.PlayerSessionStatus status = Enums.PlayerSessionStatus.READY;

    // Primary fairness counter: actual matches completed by this player
    @Column(name = "matches_played", nullable = false)
    private int matchesPlayed = 0;

    // Tie-breaker for fairness: players who have waited longest since their last match go first
    @Column(name = "last_played_at")
    private Instant lastPlayedAt;

    @Column(name = "checked_in_at")
    private Instant checkedInAt;

    @Column(name = "checked_out_at")
    private Instant checkedOutAt;

    // Virtual match offset assigned to mid-session latecomers (maxEff) so they never leapfrog on-time players
    @Column(name = "fairness_offset", nullable = false)
    private int fairnessOffset = 0;

    public Long getId() { return id; }
    public Long getSessionId() { return sessionId; }
    public void setSessionId(Long sessionId) { this.sessionId = sessionId; }
    public Long getPlayerId() { return playerId; }
    public void setPlayerId(Long playerId) { this.playerId = playerId; }
    public Enums.PlayerSessionStatus getStatus() { return status; }
    public void setStatus(Enums.PlayerSessionStatus status) { this.status = status; }
    public int getMatchesPlayed() { return matchesPlayed; }
    public void setMatchesPlayed(int matchesPlayed) { this.matchesPlayed = matchesPlayed; }
    public Instant getLastPlayedAt() { return lastPlayedAt; }
    public void setLastPlayedAt(Instant lastPlayedAt) { this.lastPlayedAt = lastPlayedAt; }
    public Instant getCheckedInAt() { return checkedInAt; }
    public void setCheckedInAt(Instant checkedInAt) { this.checkedInAt = checkedInAt; }
    public Instant getCheckedOutAt() { return checkedOutAt; }
    public void setCheckedOutAt(Instant checkedOutAt) { this.checkedOutAt = checkedOutAt; }
    public int getFairnessOffset() { return fairnessOffset; }
    public void setFairnessOffset(int fairnessOffset) { this.fairnessOffset = fairnessOffset; }
}
