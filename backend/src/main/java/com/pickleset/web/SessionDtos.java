package com.pickleset.web;

import com.pickleset.domain.Enums;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Request and Response DTO records for club session creation, attendance check-in/early-leave,
 * match pairing/cancellation, score updates, and live spectator views.
 */
public final class SessionDtos {
    private SessionDtos() {}

    public record CreateSessionRequest(
            @NotBlank @Size(min = 2, max = 120) String title,
            @NotNull Enums.SessionMode mode,
            @NotNull Enums.CourtRotationMode courtRotationMode,
            @Min(30) @Max(600) int durationMinutes,
            @Min(4) @Max(12) Integer maxPlayersPerCourt,
            @Min(0) @Max(100) Integer balancedRatio,
            @NotEmpty @Size(max = 12) List<@NotBlank @Size(max = 60) String> courtNames,
            List<Long> playerIds,
            Map<Long, Integer> playerCourtIndex,
            Instant scheduledStartAt,
            Boolean deferCheckIn,
            @Min(7) @Max(31) Integer targetScore,
            @Min(8) @Max(60) Integer minutesPerMatch,
            List<Boolean> courtInitialActive,
            List<@Size(max = 5) String> courtOpenTimes,
            List<@Size(max = 5) String> courtCloseTimes
    ) {}

    public record AddCourtRequest(
            @Size(max = 60) String name,
            Boolean active,
            @Size(max = 5) String scheduledOpenTime,
            @Size(max = 5) String scheduledCloseTime
    ) {}

    public record UpdateCourtStateRequest(
            @NotBlank String action
    ) {}

    public record AddParticipantRequest(
            Long existingPlayerId,
            @Size(min = 1, max = 80) String guestName,
            Enums.Gender gender,
            @DecimalMin("1.00") @DecimalMax("8.00") BigDecimal recRating,
            @DecimalMin("2.000") @DecimalMax("8.000") BigDecimal duprRating,
            Long assignedCourtId,
            Boolean ticketPaid
    ) {}

    public record UpdateParticipantRequest(
            Enums.PlayerSessionStatus status,
            Boolean ticketPaid,
            Long assignedCourtId
    ) {}

    public record AttendanceItem(
            @NotNull(message = "Thiếu mã người chơi.") Long playerId,
            @NotNull(message = "Thiếu trạng thái điểm danh.") Enums.PlayerSessionStatus status
    ) {}

    public record UpdateAttendanceRequest(
            @NotEmpty(message = "Danh sách điểm danh không được trống.")
            @Size(max = 200)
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

    public record SwapPlayerRequest(
            @NotNull Long outPlayerId,
            @NotNull Long inPlayerId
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
            Enums.SessionMode mode,
            Enums.CourtRotationMode courtRotationMode,
            int durationMinutes,
            int targetScore,
            int minutesPerMatch,
            int maxPlayersPerCourt,
            int balancedRatio,
            String publicCode,
            Enums.SessionStatus status,
            Instant scheduledStartAt,
            Instant createdAt
    ) {}

    public record CourtView(
            Long id,
            String name,
            int displayOrder,
            boolean active,
            boolean closingAfterMatch,
            String scheduledOpenTime,
            String scheduledCloseTime
    ) {}

    public record ParticipantView(
            Long playerId,
            String name,
            Enums.Gender gender,
            BigDecimal recRating,
            BigDecimal duprRating,
            boolean guest,
            Long assignedCourtId,
            Enums.PlayerSessionStatus status,
            boolean ticketPaid,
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
            Enums.MatchType matchType,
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
