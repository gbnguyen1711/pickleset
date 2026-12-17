package com.pickleset.web.admin;

import com.pickleset.security.AdminRateLimiter;
import com.pickleset.service.admin.AdminDashboardService;
import com.pickleset.web.admin.AdminDtos.AdminOverviewResponse;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Exposes platform-wide KPIs, 14-day growth series, and DB/JVM health metrics for staff roles.
 */
@RestController
@RequestMapping("/api/admin/overview")
public class AdminOverviewController {
    private final AdminDashboardService dashboardService;
    private final AdminRateLimiter rateLimiter;

    public AdminOverviewController(AdminDashboardService dashboardService, AdminRateLimiter rateLimiter) {
        this.dashboardService = dashboardService;
        this.rateLimiter = rateLimiter;
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('SUPPORT', 'MODERATOR', 'SUPER_ADMIN')")
    public AdminOverviewResponse getOverview(HttpServletRequest httpReq) {
        rateLimiter.checkRead(httpReq);
        return dashboardService.getOverview();
    }
}
