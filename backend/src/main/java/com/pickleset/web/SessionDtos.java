package com.pickleset.web;

import com.pickleset.domain.Enums;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

/**
 * Request and Response DTO records for single-court club sessions (4-10 players),
 * attendance check-in/early-leave, Golden Cycle match generation/cancellation,
 * score updates, and live spectator views.
 */
public final class SessionDtos {
    private SessionDtos() {}

    public record CreateSessionRequest(
            @NotBlank @Size(min = 2, max = 120) String title,
            @Min(30) @Max(600) int durationMinutes,
            @Size(max = 60) String courtName,
            @NotEmpty(message = "Vui lòng chọn từ 4 đến 10 người chơi.")
            @Size(min = 4, max = 10, message = "1 sân yêu cầu tối thiểu 4 và tối đa 10 người chơi.")
            List<@NotNull Long> playerIds,
            Instant scheduledStartAt,
            Boolean deferCheckIn,
            @Min(7) @Max(31) Integer targetScore
    ) {}

    public record UpdateParticipantRequest(
            Enums.PlayerSessionStatus status
    ) {}

    public record AttendanceItem(
            @NotNull(message = "Thiếu mã người chơi.") Long playerId,
            @NotNull(message = "Thiếu trạng thái điểm danh.") Enums.PlayerSessionStatus status
    ) {}

    public record UpdateAttendanceRequest(
            @NotEmpty(message = "Danh sách điểm danh không được trống.")
            @Size(max = 20)
            List<@Valid AttendanceItem> updates,
            boolean regenerateQueue
    ) {}

    public record CancelMatchRequest(boolean countMatch) {}

    public record CompleteMatchRequest(
            @Min(0) @Max(99) Integer scoreA,
            @Min(0) @Max(99) Integer scoreB
    ) {}

    public record UpdateScoreRequest(
            @NotNull @Min(0) @Max(99) Integer scoreA,
            @NotNull @Min(0) @Max(99) Integer scoreB
    ) {}

    public record DeleteSessionsRequest(
            @NotEmpty(message = "Vui lòng chọn ít nhất một buổi để xóa.")
            @Size(max = 50)
            List<@NotNull Long> sessionIds
    ) {}

    public record SessionSummaryResponse(
            Long id,
            Long clubId,
            String title,
            int durationMinutes,
            int targetScore,
            String publicCode,
            Enums.SessionStatus status,
            Instant scheduledStartAt,
            Instant createdAt
    ) {}

    public record CourtView(
            Long id,
            String name,
            int displayOrder
    ) {}

    public record ParticipantView(
            Long playerId,
            String name,
            Enums.Gender gender,
            BigDecimal recRating,
            BigDecimal duprRating,
            Enums.PlayerSessionStatus status,
            int matchesPlayed,
            int fairnessOffset,
            Instant lastPlayedAt,
            Instant checkedInAt,
            Instant checkedOutAt,
            boolean late,
            boolean leftEarly
    ) {}

    public record PlayerSlot(Long id, String name, BigDecimal recRating, BigDecimal duprRating) {}

    public record MatchView(
            Long id,
            Long courtId,
            String courtName,
            int roundOrder,
            PlayerSlot teamAP1,
            PlayerSlot teamAP2,
            PlayerSlot teamBP1,
            PlayerSlot teamBP2,
            Integer scoreA,
            Integer scoreB,
            Enums.ScoreStatus scoreStatus,
            Enums.MatchStatus status,
            Instant startedAt,
            Instant completedAt
    ) {}

    public record PlayerStatView(
            Long playerId,
            String name,
            BigDecimal recRating,
            int matchesPlayed,
            int scoredMatches,
            int wins,
            int losses,
            double winRate,
            int pointDiff,
            boolean mvp,
            boolean late,
            boolean leftEarly
    ) {}

    public record SessionStatsView(
            int totalMatches,
            int completedMatches,
            int scoredMatches,
            int pendingScoreMatches,
            List<PlayerStatView> leaderboard
    ) {}

    public record SessionDetailResponse(
            SessionSummaryResponse session,
            String clubName,
            List<CourtView> courts,
            List<ParticipantView> participants,
            List<MatchView> matches,
            SessionStatsView stats
    ) {}
}
