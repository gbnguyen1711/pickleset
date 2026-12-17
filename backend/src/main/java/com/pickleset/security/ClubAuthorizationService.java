package com.pickleset.security;

import com.pickleset.domain.ClubAdmin;
import com.pickleset.domain.Enums;
import com.pickleset.repository.ClubAdminRepository;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;

/**
 * Enforces club-level role-based access control (RBAC) for authenticated requests.
 * Distinguishes between operational club admins ({@code HOST} or {@code CO_HOST})
 * and club owners ({@code HOST} only) for sensitive operations like managing co-hosts or club deletion.
 */
@Service
public class ClubAuthorizationService {
    private final ClubAdminRepository clubAdminRepository;

    public ClubAuthorizationService(ClubAdminRepository clubAdminRepository) {
        this.clubAdminRepository = clubAdminRepository;
    }

    /** Extracts the authenticated user's ID from the SecurityContext, or throws 403 if absent. */
    public Long currentUserId() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getPrincipal() instanceof JwtService.AuthPrincipal principal)) {
            throw new AccessDeniedException("Chưa đăng nhập.");
        }
        return principal.userId();
    }

    /** Verifies the current user is either HOST or CO_HOST of the specified club. */
    public ClubAdmin requireAdmin(Long clubId) {
        Long userId = currentUserId();
        return clubAdminRepository.findByClubIdAndUserId(clubId, userId)
                .orElseThrow(() -> new AccessDeniedException("Bạn không có quyền quản trị CLB này."));
    }

    /** Verifies the current user holds the HOST (owner) role for the specified club. */
    public ClubAdmin requireHost(Long clubId) {
        ClubAdmin admin = requireAdmin(clubId);
        if (admin.getRole() != Enums.ClubRole.HOST) {
            throw new AccessDeniedException("Chỉ Chủ CLB (Host) mới được thực hiện thao tác này.");
        }
        return admin;
    }
}
