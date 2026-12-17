package com.pickleset.domain;

import jakarta.persistence.*;
import java.time.Instant;

/**
 * Represents a doubles match (2v2) scheduled on a specific {@link Court} within a {@link Session}.
 * Each match moves through {@code QUEUED -> PLAYING -> COMPLETED}, with optional undo back to
 * {@code PLAYING} and post-completion score editing.
 */
@Entity
@Table(name = "matches")
public class Match {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "session_id", nullable = false)
    private Long sessionId;

    @Column(name = "court_id", nullable = false)
    private Long courtId;

    // Monotonically increasing sequence number per session (used for chronological history & stats)
    @Column(name = "round_order", nullable = false)
    private int roundOrder;

    // Indicates whether this match was generated as BALANCED or MENTOR_MIX
    @Enumerated(EnumType.STRING)
    @Column(name = "match_type", nullable = false, length = 20)
    private Enums.MatchType matchType;

    // Team A player IDs (references players.id)
    @Column(name = "team_a_p1_id", nullable = false)
    private Long teamAP1Id;

    @Column(name = "team_a_p2_id", nullable = false)
    private Long teamAP2Id;

    // Team B player IDs (references players.id)
    @Column(name = "team_b_p1_id", nullable = false)
    private Long teamBP1Id;

    @Column(name = "team_b_p2_id", nullable = false)
    private Long teamBP2Id;

    // Nullable until the host enters final scores; scoreStatus flips to UPDATED once saved
    @Column(name = "score_a")
    private Integer scoreA;

    @Column(name = "score_b")
    private Integer scoreB;

    @Enumerated(EnumType.STRING)
    @Column(name = "score_status", nullable = false, length = 20)
    private Enums.ScoreStatus scoreStatus = Enums.ScoreStatus.PENDING;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Enums.MatchStatus status = Enums.MatchStatus.QUEUED;

    @Column(name = "started_at")
    private Instant startedAt;

    @Column(name = "completed_at")
    private Instant completedAt;

    public Long getId() { return id; }
    public Long getSessionId() { return sessionId; }
    public void setSessionId(Long sessionId) { this.sessionId = sessionId; }
    public Long getCourtId() { return courtId; }
    public void setCourtId(Long courtId) { this.courtId = courtId; }
    public int getRoundOrder() { return roundOrder; }
    public void setRoundOrder(int roundOrder) { this.roundOrder = roundOrder; }
    public Enums.MatchType getMatchType() { return matchType; }
    public void setMatchType(Enums.MatchType matchType) { this.matchType = matchType; }
    public Long getTeamAP1Id() { return teamAP1Id; }
    public void setTeamAP1Id(Long teamAP1Id) { this.teamAP1Id = teamAP1Id; }
    public Long getTeamAP2Id() { return teamAP2Id; }
    public void setTeamAP2Id(Long teamAP2Id) { this.teamAP2Id = teamAP2Id; }
    public Long getTeamBP1Id() { return teamBP1Id; }
    public void setTeamBP1Id(Long teamBP1Id) { this.teamBP1Id = teamBP1Id; }
    public Long getTeamBP2Id() { return teamBP2Id; }
    public void setTeamBP2Id(Long teamBP2Id) { this.teamBP2Id = teamBP2Id; }
    public Integer getScoreA() { return scoreA; }
    public void setScoreA(Integer scoreA) { this.scoreA = scoreA; }
    public Integer getScoreB() { return scoreB; }
    public void setScoreB(Integer scoreB) { this.scoreB = scoreB; }
    public Enums.ScoreStatus getScoreStatus() { return scoreStatus; }
    public void setScoreStatus(Enums.ScoreStatus scoreStatus) { this.scoreStatus = scoreStatus; }
    public Enums.MatchStatus getStatus() { return status; }
    public void setStatus(Enums.MatchStatus status) { this.status = status; }
    public Instant getStartedAt() { return startedAt; }
    public void setStartedAt(Instant startedAt) { this.startedAt = startedAt; }
    public Instant getCompletedAt() { return completedAt; }
    public void setCompletedAt(Instant completedAt) { this.completedAt = completedAt; }
}
