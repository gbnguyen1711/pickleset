package com.pickleset.web;

import com.pickleset.service.admin.SystemSettingService;
import com.pickleset.web.admin.AdminDtos.AnnouncementDto;
import com.pickleset.web.admin.AdminDtos.PublicSystemConfigResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * Unauthenticated public configuration endpoint consumed by the PickleSet frontend on boot
 * to display the global announcement banner, DUPR feature toggle, and maintenance screen.
 */
@RestController
@RequestMapping("/api/public")
public class PublicSystemController {
    private final SystemSettingService settingService;

    public PublicSystemController(SystemSettingService settingService) {
        this.settingService = settingService;
    }

    /** Lightweight liveness check used by Render / cloud load balancers (no DB hit). */
    @GetMapping("/health")
    public Map<String, String> health() {
        return Map.of("status", "UP");
    }

    @GetMapping("/system-config")
    public PublicSystemConfigResponse getPublicSystemConfig() {
        var ann = settingService.getGlobalAnnouncement();
        return new PublicSystemConfigResponse(
                settingService.isMaintenanceMode(),
                settingService.isRegistrationEnabled(),
                settingService.isDuprRatingEnabled(),
                new AnnouncementDto(ann.enabled(), ann.message(), ann.type())
        );
    }
}
