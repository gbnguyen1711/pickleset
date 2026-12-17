package com.pickleset.service.admin;

import com.pickleset.domain.Club;
import com.pickleset.domain.ClubAdmin;
import com.pickleset.domain.Enums;
import com.pickleset.domain.User;
import com.pickleset.repository.ClubAdminRepository;
import com.pickleset.repository.ClubRepository;
import com.pickleset.repository.UserRepository;
import com.pickleset.security.ClubAuthorizationService;
import com.pickleset.security.UserAuthCache;
import com.pickleset.web.admin.AdminDtos.*;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Administrative user management service implementing paginated search, instant suspension,
 * club quota/tier updates, force logout, and {@code SUPER_ADMIN}-only role management with
 * strict anti-footgun invariants (no self-lockout, no self-demotion, always >= 1 active SUPER_ADMIN).
 */
@Service
public class AdminUserService {
    private static final int MAX_PAGE_SIZE = 100;

    private final UserRepository userRepository;
    private final ClubAdminRepository clubAdminRepository;
    private final ClubRepository clubRepository;
    private final ClubAuthorizationService authService;
    private final AdminAuditService auditService;
    private final UserAuthCache userAuthCache;

    public AdminUserService(UserRepository userRepository, ClubAdminRepository clubAdminRepository,
                            ClubRepository clubRepository, ClubAuthorizationService authService,
                            AdminAuditService auditService, UserAuthCache userAuthCache) {
        this.userRepository = userRepository;
        this.clubAdminRepository = clubAdminRepository;
        this.clubRepository = clubRepository;
        this.authService = authService;
        this.auditService = auditService;
        this.userAuthCache = userAuthCache;
    }

    @Transactional(readOnly = true)
    public PageResponse<AdminUserSummary> listUsers(int page, int size, String search,
                                                    Enums.UserStatus status, Enums.SystemRole role,
                                                    Enums.PlanTier tier) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(MAX_PAGE_SIZE, size));
        String normalizedSearch = search != null ? search.trim() : null;

        Page<User> result = userRepository.searchAdminUsers(
                normalizedSearch, status, role, tier, PageRequest.of(safePage, safeSize)
        );
        List<User> users = result.getContent();
        Map<Long, Long> hostedCounts = batchHostedCounts(users);

        List<AdminUserSummary> items = users.stream()
                .map(u -> toSummary(u, hostedCounts.getOrDefault(u.getId(), 0L)))
                .toList();

        return new PageResponse<>(items, result.getNumber(), result.getSize(),
                result.getTotalElements(), result.getTotalPages());
    }

    @Transactional(readOnly = true)
    public AdminUserDetailResponse getUserDetail(Long userId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy tài khoản."));
        List<ClubAdmin> memberships = clubAdminRepository.findByUserId(userId);
        long hostedCount = memberships.stream().filter(m -> m.getRole() == Enums.ClubRole.HOST).count();

        Map<Long, Club> clubsById = memberships.isEmpty()
                ? Map.of()
                : clubRepository.findAllById(memberships.stream().map(ClubAdmin::getClubId).toList())
                        .stream().collect(Collectors.toMap(Club::getId, Function.identity()));

        List<UserClubMembershipView> clubViews = memberships.stream()
                .map(m -> {
                    Club c = clubsById.get(m.getClubId());
                    return new UserClubMembershipView(
                            m.getClubId(),
                            c != null ? c.getName() : "—",
                            c != null ? c.getPublicSlug() : "",
                            m.getRole()
                    );
                })
                .toList();

        return new AdminUserDetailResponse(toSummary(user, hostedCount), clubViews);
    }

    @Transactional
    public AdminUserSummary updateStatus(Long targetUserId, UpdateUserStatusRequest req, HttpServletRequest httpReq) {
        Long actorId = authService.currentUserId();
        User target = userRepository.findById(targetUserId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy tài khoản."));

        if (req.status() == Enums.UserStatus.SUSPENDED) {
            if (Objects.equals(actorId, targetUserId)) {
                throw new IllegalStateException("Không thể tự khóa tài khoản của chính mình.");
            }
            if (target.getSystemRole() == Enums.SystemRole.SUPER_ADMIN) {
                long activeSuperAdmins = userRepository.countBySystemRoleAndStatus(
                        Enums.SystemRole.SUPER_ADMIN, Enums.UserStatus.ACTIVE);
                if (activeSuperAdmins <= 1 && target.getStatus() == Enums.UserStatus.ACTIVE) {
                    throw new IllegalStateException("Hệ thống phải luôn giữ tối thiểu 1 SUPER_ADMIN đang hoạt động.");
                }
            }
        }

        Map<String, Object> before = Map.of(
                "status", target.getStatus().name(),
                "tokenVersion", target.getTokenVersion()
        );

        target.setStatus(req.status());
        if (req.status() == Enums.UserStatus.SUSPENDED) {
            target.setSuspendedReason(req.reason() != null && !req.reason().isBlank() ? req.reason().trim() : null);
            target.setSuspendedAt(Instant.now());
            // Immediately invalidate all existing JWTs held by the suspended user
            target.setTokenVersion(target.getTokenVersion() + 1);
        } else {
            target.setSuspendedReason(null);
            target.setSuspendedAt(null);
        }
        target = userRepository.save(target);
        userAuthCache.evict(target.getId());

        Map<String, Object> after = Map.of(
                "status", target.getStatus().name(),
                "tokenVersion", target.getTokenVersion()
        );
        String action = req.status() == Enums.UserStatus.SUSPENDED ? "USER_SUSPENDED" : "USER_REACTIVATED";
        auditService.logAction(action, "USER", String.valueOf(target.getId()), before, after, req.reason(), httpReq);

        long hostedCount = clubAdminRepository.findByUserId(target.getId()).stream()
                .filter(m -> m.getRole() == Enums.ClubRole.HOST).count();
        return toSummary(target, hostedCount);
    }

    @Transactional
    public AdminUserSummary updateQuota(Long targetUserId, UpdateUserQuotaRequest req, HttpServletRequest httpReq) {
        User target = userRepository.findById(targetUserId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy tài khoản."));

        Map<String, Object> before = Map.of(
                "maxClubs", target.getMaxClubs(),
                "planTier", target.getPlanTier().name()
        );

        target.setMaxClubs(req.maxClubs());
        target.setPlanTier(req.planTier());
        target = userRepository.save(target);

        Map<String, Object> after = Map.of(
                "maxClubs", target.getMaxClubs(),
                "planTier", target.getPlanTier().name()
        );
        auditService.logAction("USER_QUOTA_UPDATED", "USER", String.valueOf(target.getId()),
                before, after, req.reason(), httpReq);

        long hostedCount = clubAdminRepository.findByUserId(target.getId()).stream()
                .filter(m -> m.getRole() == Enums.ClubRole.HOST).count();
        return toSummary(target, hostedCount);
    }

    @Transactional
    public AdminUserSummary updateRole(Long targetUserId, UpdateUserRoleRequest req, HttpServletRequest httpReq) {
        Long actorId = authService.currentUserId();
        User target = userRepository.findById(targetUserId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy tài khoản."));

        if (Objects.equals(actorId, targetUserId)) {
            throw new IllegalStateException("Không thể tự thay đổi vai trò hệ thống của chính mình.");
        }

        if (target.getSystemRole() == Enums.SystemRole.SUPER_ADMIN
                && req.systemRole() != Enums.SystemRole.SUPER_ADMIN
                && target.getStatus() == Enums.UserStatus.ACTIVE) {
            long activeSuperAdmins = userRepository.countBySystemRoleAndStatus(
                    Enums.SystemRole.SUPER_ADMIN, Enums.UserStatus.ACTIVE);
            if (activeSuperAdmins <= 1) {
                throw new IllegalStateException("Hệ thống phải luôn giữ tối thiểu 1 SUPER_ADMIN đang hoạt động.");
            }
        }

        Enums.SystemRole previousRole = target.getSystemRole();
        Map<String, Object> before = Map.of(
                "systemRole", previousRole.name(),
                "tokenVersion", target.getTokenVersion()
        );

        target.setSystemRole(req.systemRole());
        // Revoke active sessions immediately whenever a user is demoted
        if (req.systemRole().ordinal() < previousRole.ordinal()) {
            target.setTokenVersion(target.getTokenVersion() + 1);
        }
        target = userRepository.save(target);
        userAuthCache.evict(target.getId());

        Map<String, Object> after = Map.of(
                "systemRole", target.getSystemRole().name(),
                "tokenVersion", target.getTokenVersion()
        );
        auditService.logAction("USER_ROLE_CHANGED", "USER", String.valueOf(target.getId()),
                before, after, req.reason(), httpReq);

        long hostedCount = clubAdminRepository.findByUserId(target.getId()).stream()
                .filter(m -> m.getRole() == Enums.ClubRole.HOST).count();
        return toSummary(target, hostedCount);
    }

    @Transactional
    public void forceLogout(Long targetUserId, HttpServletRequest httpReq) {
        User target = userRepository.findById(targetUserId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy tài khoản."));

        int prevVersion = target.getTokenVersion();
        target.setTokenVersion(prevVersion + 1);
        userRepository.save(target);
        userAuthCache.evict(target.getId());

        auditService.logAction(
                "USER_FORCE_LOGOUT",
                "USER",
                String.valueOf(target.getId()),
                Map.of("tokenVersion", prevVersion),
                Map.of("tokenVersion", target.getTokenVersion()),
                "Ép đăng xuất mọi thiết bị",
                httpReq
        );
    }

    private Map<Long, Long> batchHostedCounts(List<User> users) {
        if (users.isEmpty()) return Map.of();
        List<Long> ids = users.stream().map(User::getId).toList();
        Map<Long, Long> map = new HashMap<>();
        for (Object[] row : clubAdminRepository.countByRoleForUsers(Enums.ClubRole.HOST, ids)) {
            map.put((Long) row[0], (Long) row[1]);
        }
        return map;
    }

    private AdminUserSummary toSummary(User u, long hostedClubCount) {
        return new AdminUserSummary(
                u.getId(),
                u.getEmail(),
                u.getDisplayName(),
                u.getSystemRole(),
                u.getStatus(),
                u.getSuspendedReason(),
                u.getSuspendedAt(),
                u.getMaxClubs(),
                u.getPlanTier(),
                hostedClubCount,
                u.getLastLoginAt(),
                u.getCreatedAt()
        );
    }
}
