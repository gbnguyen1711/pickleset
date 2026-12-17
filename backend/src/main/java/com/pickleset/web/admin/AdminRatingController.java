package com.pickleset.web.admin;

import com.pickleset.security.AdminRateLimiter;
import com.pickleset.service.admin.AdminDashboardService;
import com.pickleset.web.admin.AdminDtos.RatingAnalyticsResponse;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Exposes platform-wide player rating distribution and top-rated player statistics.
 */
@RestController
@RequestMapping("/api/admin/ratings")
public class AdminRatingController {
    private final AdminDashboardService dashboardService;
    private final AdminRateLimiter rateLimiter;

    public AdminRatingController(AdminDashboardService dashboardService, AdminRateLimiter rateLimiter) {
        this.dashboardService = dashboardService;
        this.rateLimiter = rateLimiter;
    }

    @GetMapping("/analytics")
    @PreAuthorize("hasAnyRole('SUPPORT', 'MODERATOR', 'SUPER_ADMIN')")
    public RatingAnalyticsResponse getAnalytics(HttpServletRequest httpReq) {
        rateLimiter.checkRead(httpReq);
        return dashboardService.getRatingAnalytics();
    }
}
