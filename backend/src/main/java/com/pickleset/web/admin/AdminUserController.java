package com.pickleset.web.admin;

import com.pickleset.domain.Enums;
import com.pickleset.security.AdminRateLimiter;
import com.pickleset.service.admin.AdminUserService;
import com.pickleset.web.admin.AdminDtos.*;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

/**
 * Administrative endpoints for browsing users, managing suspension/quota/force-logout
 * ({@code MODERATOR+}), and changing platform {@code systemRole} ({@code SUPER_ADMIN} only).
 */
@RestController
@RequestMapping("/api/admin/users")
public class AdminUserController {
    private final AdminUserService userService;
    private final AdminRateLimiter rateLimiter;

    public AdminUserController(AdminUserService userService, AdminRateLimiter rateLimiter) {
        this.userService = userService;
        this.rateLimiter = rateLimiter;
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('SUPPORT', 'MODERATOR', 'SUPER_ADMIN')")
    public PageResponse<AdminUserSummary> listUsers(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) Enums.UserStatus status,
            @RequestParam(required = false) Enums.SystemRole role,
            @RequestParam(required = false) Enums.PlanTier tier,
            HttpServletRequest httpReq) {
        rateLimiter.checkRead(httpReq);
        return userService.listUsers(page, size, search, status, role, tier);
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAnyRole('SUPPORT', 'MODERATOR', 'SUPER_ADMIN')")
    public AdminUserDetailResponse getUserDetail(@PathVariable Long id, HttpServletRequest httpReq) {
        rateLimiter.checkRead(httpReq);
        return userService.getUserDetail(id);
    }

    @PatchMapping("/{id}/status")
    @PreAuthorize("hasAnyRole('MODERATOR', 'SUPER_ADMIN')")
    public AdminUserSummary updateStatus(@PathVariable Long id,
                                         @Valid @RequestBody UpdateUserStatusRequest req,
                                         HttpServletRequest httpReq) {
        rateLimiter.checkWrite(httpReq);
        return userService.updateStatus(id, req, httpReq);
    }

    @PatchMapping("/{id}/quota")
    @PreAuthorize("hasAnyRole('MODERATOR', 'SUPER_ADMIN')")
    public AdminUserSummary updateQuota(@PathVariable Long id,
                                        @Valid @RequestBody UpdateUserQuotaRequest req,
                                        HttpServletRequest httpReq) {
        rateLimiter.checkWrite(httpReq);
        return userService.updateQuota(id, req, httpReq);
    }

    @PatchMapping("/{id}/role")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public AdminUserSummary updateRole(@PathVariable Long id,
                                       @Valid @RequestBody UpdateUserRoleRequest req,
                                       HttpServletRequest httpReq) {
        rateLimiter.checkWrite(httpReq);
        return userService.updateRole(id, req, httpReq);
    }

    @PostMapping("/{id}/force-logout")
    @PreAuthorize("hasAnyRole('MODERATOR', 'SUPER_ADMIN')")
    public ResponseEntity<Void> forceLogout(@PathVariable Long id, HttpServletRequest httpReq) {
        rateLimiter.checkWrite(httpReq);
        userService.forceLogout(id, httpReq);
        return ResponseEntity.noContent().build();
    }
}
