package com.pickleset.web.admin;

import com.pickleset.security.AdminRateLimiter;
import com.pickleset.security.ClubAuthorizationService;
import com.pickleset.service.admin.AdminAuditService;
import com.pickleset.service.admin.SystemSettingService;
import com.pickleset.web.admin.AdminDtos.*;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/**
 * Administrative endpoints for reading ({@code SUPPORT+}) and updating ({@code SUPER_ADMIN} only)
 * dynamic runtime settings, feature flags, maintenance mode, and the global announcement banner.
 */
@RestController
@RequestMapping("/api/admin/settings")
public class AdminSettingController {
    private final SystemSettingService settingService;
    private final AdminAuditService auditService;
    private final ClubAuthorizationService authService;
    private final AdminRateLimiter rateLimiter;

    public AdminSettingController(SystemSettingService settingService, AdminAuditService auditService,
                                  ClubAuthorizationService authService, AdminRateLimiter rateLimiter) {
        this.settingService = settingService;
        this.auditService = auditService;
        this.authService = authService;
        this.rateLimiter = rateLimiter;
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('SUPPORT', 'MODERATOR', 'SUPER_ADMIN')")
    public SystemSettingsResponse getSettings(HttpServletRequest httpReq) {
        rateLimiter.checkRead(httpReq);
        return currentSnapshot();
    }

    @PutMapping
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    @Transactional
    public SystemSettingsResponse updateSettings(@Valid @RequestBody UpdateSystemSettingsRequest req,
                                                 HttpServletRequest httpReq) {
        rateLimiter.checkWrite(httpReq);
        Long actorId = authService.currentUserId();
        SystemSettingsResponse before = currentSnapshot();

        settingService.upsertSetting(
                SystemSettingService.KEY_DEFAULT_MAX_CLUBS,
                String.valueOf(req.defaultMaxClubs()),
                null,
                actorId
        );
        settingService.upsertSetting(
                SystemSettingService.KEY_MAINTENANCE_MODE,
                String.valueOf(req.maintenanceMode()),
                null,
                actorId
        );
        settingService.upsertSetting(
                SystemSettingService.KEY_ENABLE_REGISTRATION,
                String.valueOf(req.enableRegistration()),
                null,
                actorId
        );
        settingService.upsertSetting(
                SystemSettingService.KEY_ENABLE_DUPR_RATING,
                String.valueOf(req.enableDuprRating()),
                null,
                actorId
        );
        settingService.updateAnnouncement(
                req.globalAnnouncement().enabled(),
                req.globalAnnouncement().message(),
                req.globalAnnouncement().type(),
                actorId
        );

        SystemSettingsResponse after = currentSnapshot();
        auditService.logAction("SETTING_UPDATED", "SYSTEM", "system_settings", before, after,
                "Cập nhật cấu hình hệ thống", httpReq);
        return after;
    }

    private SystemSettingsResponse currentSnapshot() {
        var ann = settingService.getGlobalAnnouncement();
        return new SystemSettingsResponse(
                settingService.getDefaultMaxClubs(),
                settingService.isMaintenanceMode(),
                settingService.isRegistrationEnabled(),
                settingService.isDuprRatingEnabled(),
                new AnnouncementDto(ann.enabled(), ann.message(), ann.type())
        );
    }
}
