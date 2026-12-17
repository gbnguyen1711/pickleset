package com.pickleset.web.admin;

import com.pickleset.domain.Enums;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

/**
 * Strictly typed Request/Response DTOs for {@code /api/admin/**} and {@code /api/public/system-config}.
 * Never exposes sensitive credentials such as {@code passwordHash}.
 */
public final class AdminDtos {
    private AdminDtos() {}

    public record PageResponse<T>(
            List<T> items,
            int page,
            int size,
            long totalElements,
            int totalPages
    ) {}

    // --- 1. Overview & Health ---
    public record DailyGrowthPoint(String date, long newUsers, long newSessions) {}

    public record SystemHealthView(
            String databaseStatus,
            long uptimeSeconds,
            long memoryUsedMb,
            long memoryMaxMb
    ) {}

    public record AdminOverviewResponse(
            long totalUsers,
            long newUsersLast7Days,
            long totalClubs,
            long totalSessions,
            long completedMatches,
            long liveSessions,
            List<DailyGrowthPoint> growth14Days,
            SystemHealthView health
    ) {}

    // --- 2. Users & RBAC ---
    public record AdminUserSummary(
            Long id,
            String email,
            String displayName,
            Enums.SystemRole systemRole,
            Enums.UserStatus status,
            String suspendedReason,
            Instant suspendedAt,
            int maxClubs,
            Enums.PlanTier planTier,
            long hostedClubCount,
            Instant lastLoginAt,
            Instant createdAt
    ) {}

    public record UserClubMembershipView(
            Long clubId,
            String clubName,
            String publicSlug,
            Enums.ClubRole role
    ) {}

    public record AdminUserDetailResponse(
            AdminUserSummary user,
            List<UserClubMembershipView> clubs
    ) {}

    public record UpdateUserStatusRequest(
            @NotNull(message = "Vui lòng chọn trạng thái tài khoản.")
            Enums.UserStatus status,
            @Size(max = 240, message = "Lý do tối đa 240 ký tự.")
            String reason
    ) {}

    public record UpdateUserQuotaRequest(
            @NotNull(message = "Vui lòng nhập hạn mức CLB.")
            @Min(value = 0, message = "Hạn mức CLB tối thiểu là 0.")
            @Max(value = 200, message = "Hạn mức CLB tối đa là 200.")
            Integer maxClubs,
            @NotNull(message = "Vui lòng chọn gói tài khoản.")
            Enums.PlanTier planTier,
            @Size(max = 240, message = "Lý do tối đa 240 ký tự.")
            String reason
    ) {}

    public record UpdateUserRoleRequest(
            @NotNull(message = "Vui lòng chọn vai trò hệ thống.")
            Enums.SystemRole systemRole,
            @Size(max = 240, message = "Lý do tối đa 240 ký tự.")
            String reason
    ) {}

    // --- 3. Clubs & Sessions ---
    public record AdminClubSummary(
            Long id,
            String name,
            String publicSlug,
            Long ownerId,
            String ownerEmail,
            String ownerName,
            long playerCount,
            long sessionCount,
            boolean hasLiveSession,
            Instant createdAt
    ) {}

    public record ClubAdminItem(
            Long userId,
            String email,
            String displayName,
            Enums.ClubRole role
    ) {}

    public record ClubSessionItem(
            Long id,
            String title,
            Enums.SessionMode mode,
            Enums.SessionStatus status,
            int durationMinutes,
            Instant createdAt
    ) {}

    public record AdminClubDetailResponse(
            AdminClubSummary club,
            List<ClubAdminItem> admins,
            List<ClubSessionItem> recentSessions
    ) {}

    public record TransferClubOwnerRequest(
            @NotBlank(message = "Vui lòng nhập email chủ CLB mới.")
            @Email(message = "Email chủ CLB mới không hợp lệ.")
            String newOwnerEmail,
            @Size(max = 240, message = "Lý do tối đa 240 ký tự.")
            String reason
    ) {}

    // --- 4. Ratings Analytics ---
    public record RatingBucketView(String label, long count) {}

    public record TopPlayerRatingView(
            Long playerId,
            String name,
            String clubName,
            BigDecimal recRating,
            BigDecimal duprRating,
            boolean guest
    ) {}

    public record RatingAnalyticsResponse(
            long totalPlayers,
            long guestPlayers,
            long duprPlayers,
            List<RatingBucketView> distribution,
            List<TopPlayerRatingView> topPlayers
    ) {}

    // --- 5. System Settings & Public Config ---
    public record AnnouncementDto(
            boolean enabled,
            @Size(max = 240, message = "Nội dung thông báo tối đa 240 ký tự.")
            String message,
            @NotBlank(message = "Loại thông báo không được trống.")
            @Pattern(regexp = "info|warning|danger", message = "Loại thông báo chỉ nhận: info, warning, danger.")
            String type
    ) {}

    public record SystemSettingsResponse(
            int defaultMaxClubs,
            boolean maintenanceMode,
            boolean enableRegistration,
            boolean enableDuprRating,
            AnnouncementDto globalAnnouncement
    ) {}

    public record UpdateSystemSettingsRequest(
            @NotNull(message = "Vui lòng nhập hạn mức CLB mặc định.")
            @Min(value = 1, message = "Hạn mức CLB mặc định tối thiểu là 1.")
            @Max(value = 100, message = "Hạn mức CLB mặc định tối đa là 100.")
            Integer defaultMaxClubs,
            @NotNull(message = "Thiếu trạng thái chế độ bảo trì.")
            Boolean maintenanceMode,
            @NotNull(message = "Thiếu trạng thái cho phép đăng ký.")
            Boolean enableRegistration,
            @NotNull(message = "Thiếu trạng thái đo trình DUPR.")
            Boolean enableDuprRating,
            @NotNull(message = "Thiếu cấu hình thông báo toàn hệ thống.")
            @Valid
            AnnouncementDto globalAnnouncement
    ) {}

    public record PublicSystemConfigResponse(
            boolean maintenanceMode,
            boolean enableRegistration,
            boolean enableDuprRating,
            AnnouncementDto globalAnnouncement
    ) {}

    // --- 6. Audit Logs ---
    public record AdminAuditLogView(
            Long id,
            Long actorId,
            String actorEmail,
            String actorRole,
            String action,
            String targetType,
            String targetId,
            String changesJson,
            String reason,
            String ipAddress,
            String userAgent,
            Instant createdAt
    ) {}
}
