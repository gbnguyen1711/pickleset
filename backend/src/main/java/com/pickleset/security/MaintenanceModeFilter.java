package com.pickleset.security;

import com.pickleset.domain.Enums;
import com.pickleset.service.admin.SystemSettingService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.MediaType;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

/**
 * Servlet filter enforcing global {@code maintenance_mode}.
 * Runs immediately after {@link JwtAuthFilter}: when maintenance mode is active, blocks regular
 * {@link Enums.SystemRole#USER} and unauthenticated traffic with HTTP 503 JSON, while still allowing:
 * <ul>
 *   <li>{@code OPTIONS} preflight and {@code /error}</li>
 *   <li>{@code /api/auth/login} (so platform admins can sign in during maintenance)</li>
 *   <li>{@code /api/public/system-config} (so the frontend can read maintenance & banner state)</li>
 *   <li>{@code /api/admin/**} (delegated to Spring Security RBAC so unauthorized probes still log 403)</li>
 *   <li>Any authenticated admin ({@code SUPPORT}, {@code MODERATOR}, {@code SUPER_ADMIN})</li>
 * </ul>
 */
@Component
public class MaintenanceModeFilter extends OncePerRequestFilter {
    private final SystemSettingService systemSettingService;

    public MaintenanceModeFilter(SystemSettingService systemSettingService) {
        this.systemSettingService = systemSettingService;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        if (!systemSettingService.isMaintenanceMode()) {
            filterChain.doFilter(request, response);
            return;
        }

        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            filterChain.doFilter(request, response);
            return;
        }

        String path = request.getServletPath();
        if (path == null || path.isEmpty()) {
            path = request.getRequestURI();
        }

        if ("/error".equals(path)
                || "/api/auth/login".equals(path)
                || "/api/public/health".equals(path)
                || "/api/public/system-config".equals(path)
                || path.startsWith("/api/admin")) {
            filterChain.doFilter(request, response);
            return;
        }

        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null
                && auth.getPrincipal() instanceof JwtService.AuthPrincipal principal
                && principal.systemRole() != null
                && principal.systemRole() != Enums.SystemRole.USER) {
            filterChain.doFilter(request, response);
            return;
        }

        response.setStatus(HttpServletResponse.SC_SERVICE_UNAVAILABLE);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.getWriter().write(
                "{\"error\":\"Hệ thống đang tạm bảo trì để nâng cấp. Vui lòng quay lại sau ít phút.\",\"maintenance\":true}"
        );
    }
}
