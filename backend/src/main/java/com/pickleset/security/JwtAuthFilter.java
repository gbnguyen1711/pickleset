package com.pickleset.security;

import com.pickleset.domain.Enums;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Optional;

/**
 * Servlet filter that authenticates incoming HTTP requests via {@code Authorization: Bearer <jwt>}.
 * Verifies cryptographic signature, expiry, and live user auth state (backed by short-TTL
 * {@link UserAuthCache} with instant eviction on password/status/role updates):
 * <ol>
 *   <li>{@code user.tokenVersion == token.tv} (instant revocation on logout, password change, or role demotion)</li>
 *   <li>{@code user.status == ACTIVE} (instant 403 block for suspended accounts)</li>
 *   <li>Authoritative {@code ROLE_<SYSTEM_ROLE>} loaded from database/cache (never trusted from JWT claims)</li>
 * </ol>
 */
@Component
public class JwtAuthFilter extends OncePerRequestFilter {
    private final JwtService jwtService;
    private final UserAuthCache userAuthCache;

    public JwtAuthFilter(JwtService jwtService, UserAuthCache userAuthCache) {
        this.jwtService = jwtService;
        this.userAuthCache = userAuthCache;
    }

    // Skip JWT validation on public auth/health endpoints so stale/expired client tokens don't interfere
    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getServletPath();
        return "/api/auth/login".equals(path)
                || "/api/auth/register".equals(path)
                || "/api/public/health".equals(path);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        String header = request.getHeader("Authorization");
        if (header != null && header.startsWith("Bearer ")) {
            String token = header.substring(7);
            try {
                JwtService.AuthPrincipal tokenPrincipal = jwtService.parseToken(token);
                Optional<UserAuthCache.CachedUserAuth> optUser = userAuthCache.findByUserId(tokenPrincipal.userId());

                if (optUser.isEmpty() || optUser.get().tokenVersion() != tokenPrincipal.tokenVersion()) {
                    SecurityContextHolder.clearContext();
                } else {
                    UserAuthCache.CachedUserAuth user = optUser.get();
                    if (user.status() != Enums.UserStatus.ACTIVE) {
                        SecurityContextHolder.clearContext();
                        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
                        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
                        response.getWriter().write(
                                "{\"error\":\"Tài khoản của bạn đã bị tạm khóa. Vui lòng liên hệ quản trị viên.\"}"
                        );
                        return;
                    }

                    Enums.SystemRole role = user.systemRole() != null
                            ? user.systemRole()
                            : Enums.SystemRole.USER;
                    JwtService.AuthPrincipal dbPrincipal = new JwtService.AuthPrincipal(
                            user.userId(), user.email(), user.tokenVersion(), role
                    );
                    var authorities = List.of(new SimpleGrantedAuthority("ROLE_" + role.name()));
                    var auth = new UsernamePasswordAuthenticationToken(dbPrincipal, null, authorities);
                    SecurityContextHolder.getContext().setAuthentication(auth);
                }
            } catch (Exception ignored) {
                // Invalid, expired, or tampered token: leave unauthenticated so Spring Security returns 401
                SecurityContextHolder.clearContext();
            }
        }
        filterChain.doFilter(request, response);
    }
}
