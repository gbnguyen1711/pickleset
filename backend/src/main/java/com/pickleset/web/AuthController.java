package com.pickleset.web;

import com.pickleset.domain.Enums;
import com.pickleset.domain.User;
import com.pickleset.repository.UserRepository;
import com.pickleset.security.AuthRateLimiter;
import com.pickleset.security.ClubAuthorizationService;
import com.pickleset.security.JwtService;
import com.pickleset.security.UserAuthCache;
import com.pickleset.service.admin.SystemSettingService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;

/**
 * REST controller handling account registration, login, profile lookup, and password rotation.
 * Enforces {@code enable_registration} feature flag, blocks suspended accounts from signing in,
 * prevents Mass Assignment on privileged user columns, records {@code lastLoginAt}, and returns
 * sanitized account metadata (never exposing {@code passwordHash}).
 */
@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final ClubAuthorizationService authService;
    private final AuthRateLimiter rateLimiter;
    private final SystemSettingService systemSettingService;
    private final UserAuthCache userAuthCache;

    public AuthController(UserRepository userRepository, PasswordEncoder passwordEncoder,
                          JwtService jwtService, ClubAuthorizationService authService,
                          AuthRateLimiter rateLimiter, SystemSettingService systemSettingService,
                          UserAuthCache userAuthCache) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.authService = authService;
        this.rateLimiter = rateLimiter;
        this.systemSettingService = systemSettingService;
        this.userAuthCache = userAuthCache;
    }

    /** Strict whitelist DTO preventing Mass Assignment of systemRole, status, maxClubs, or planTier. */
    public record RegisterRequest(
            @NotBlank(message = "Vui lòng nhập email.")
            @Email(message = "Email không đúng định dạng.")
            @Size(max = 120, message = "Email tối đa 120 ký tự.") String email,
            @NotBlank(message = "Vui lòng nhập mật khẩu.")
            @Size(min = 6, max = 72, message = "Mật khẩu phải từ 6 đến 72 ký tự.") String password,
            @NotBlank(message = "Vui lòng nhập tên hiển thị.")
            @Size(min = 2, max = 80, message = "Tên hiển thị phải từ 2 đến 80 ký tự.") String displayName) {}

    public record LoginRequest(
            @NotBlank(message = "Vui lòng nhập email.")
            @Email(message = "Email không đúng định dạng.") String email,
            @NotBlank(message = "Vui lòng nhập mật khẩu.") String password) {}

    public record ChangePasswordRequest(
            @NotBlank(message = "Vui lòng nhập mật khẩu hiện tại.") String currentPassword,
            @NotBlank(message = "Vui lòng nhập mật khẩu mới.")
            @Size(min = 6, max = 72, message = "Mật khẩu mới phải từ 6 đến 72 ký tự.") String newPassword) {}

    public record AuthResponse(
            String token,
            Long userId,
            String email,
            String displayName,
            Enums.SystemRole systemRole,
            int maxClubs,
            Enums.PlanTier planTier
    ) {}

    /** Registers a new host account (when registration is enabled) and immediately returns a signed JWT. */
    @PostMapping("/register")
    @Transactional
    public ResponseEntity<AuthResponse> register(@Valid @RequestBody RegisterRequest req, HttpServletRequest httpReq) {
        rateLimiter.checkAllowed("reg:" + clientIp(httpReq));
        if (!systemSettingService.isRegistrationEnabled()) {
            throw new AccessDeniedException("Hệ thống hiện đang tạm đóng đăng ký tài khoản mới.");
        }
        String normalizedEmail = req.email().trim().toLowerCase();
        if (userRepository.existsByEmailIgnoreCase(normalizedEmail)) {
            throw new IllegalStateException("Email này đã được đăng ký.");
        }
        User user = new User();
        user.setEmail(normalizedEmail);
        user.setPasswordHash(passwordEncoder.encode(req.password()));
        user.setDisplayName(req.displayName().trim());
        // Explicitly pin privileged fields to safe defaults (anti-mass-assignment)
        user.setSystemRole(Enums.SystemRole.USER);
        user.setStatus(Enums.UserStatus.ACTIVE);
        user.setPlanTier(Enums.PlanTier.FREE);
        user.setMaxClubs(systemSettingService.getDefaultMaxClubs());
        user.setLastLoginAt(Instant.now());
        user = userRepository.save(user);

        String token = jwtService.generateToken(user.getId(), user.getEmail(), user.getTokenVersion());
        return ResponseEntity.ok(toResponse(token, user));
    }

    /**
     * Authenticates an existing user with email + password and returns a signed JWT.
     * Rejects {@link Enums.UserStatus#SUSPENDED} accounts and updates {@code lastLoginAt}.
     */
    @PostMapping("/login")
    @Transactional
    public ResponseEntity<AuthResponse> login(@Valid @RequestBody LoginRequest req, HttpServletRequest httpReq) {
        String normalizedEmail = req.email().trim().toLowerCase();
        rateLimiter.checkAllowed("login:" + clientIp(httpReq) + ":" + normalizedEmail);
        User user = userRepository.findByEmailIgnoreCase(normalizedEmail)
                .orElseThrow(() -> new IllegalArgumentException("Email hoặc mật khẩu không đúng."));
        if (!passwordEncoder.matches(req.password(), user.getPasswordHash())) {
            throw new IllegalArgumentException("Email hoặc mật khẩu không đúng.");
        }
        if (user.getStatus() != Enums.UserStatus.ACTIVE) {
            String suffix = (user.getSuspendedReason() != null && !user.getSuspendedReason().isBlank())
                    ? " Lý do: " + user.getSuspendedReason()
                    : " Vui lòng liên hệ quản trị viên.";
            throw new AccessDeniedException("Tài khoản của bạn đã bị tạm khóa." + suffix);
        }
        user.setLastLoginAt(Instant.now());
        user = userRepository.save(user);

        String token = jwtService.generateToken(user.getId(), user.getEmail(), user.getTokenVersion());
        return ResponseEntity.ok(toResponse(token, user));
    }

    /** Returns the currently authenticated user's profile (token field omitted). */
    @GetMapping("/me")
    public ResponseEntity<AuthResponse> me() {
        Long userId = authService.currentUserId();
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy tài khoản."));
        return ResponseEntity.ok(toResponse(null, user));
    }

    /**
     * Updates the user's password and increments {@code tokenVersion} so all previously issued
     * JWTs on other devices are immediately invalidated, returning a fresh token for the caller.
     */
    @PutMapping("/password")
    @Transactional
    public ResponseEntity<AuthResponse> changePassword(@Valid @RequestBody ChangePasswordRequest req) {
        Long userId = authService.currentUserId();
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy tài khoản."));
        if (!passwordEncoder.matches(req.currentPassword(), user.getPasswordHash())) {
            throw new IllegalArgumentException("Mật khẩu hiện tại không đúng.");
        }
        user.setPasswordHash(passwordEncoder.encode(req.newPassword()));
        user.setTokenVersion(user.getTokenVersion() + 1);
        user = userRepository.save(user);
        userAuthCache.evict(user.getId());
        String newToken = jwtService.generateToken(user.getId(), user.getEmail(), user.getTokenVersion());
        return ResponseEntity.ok(toResponse(newToken, user));
    }

    private AuthResponse toResponse(String token, User user) {
        return new AuthResponse(
                token,
                user.getId(),
                user.getEmail(),
                user.getDisplayName(),
                user.getSystemRole(),
                user.getMaxClubs(),
                user.getPlanTier()
        );
    }

    /** Resolves the originating client IP, honoring the first entry in {@code X-Forwarded-For} behind proxies. */
    private String clientIp(HttpServletRequest req) {
        String xff = req.getHeader("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            return xff.split(",")[0].trim();
        }
        return req.getRemoteAddr() != null ? req.getRemoteAddr() : "unknown";
    }
}
