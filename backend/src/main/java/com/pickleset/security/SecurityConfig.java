package com.pickleset.security;

import com.pickleset.service.admin.AdminAuditService;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;

/**
 * Spring Security configuration for the PickleSet stateless REST API.
 * Enables method-level RBAC ({@code @PreAuthorize}), locks down {@code /api/admin/**} to platform
 * staff roles ({@code SUPPORT}, {@code MODERATOR}, {@code SUPER_ADMIN}) with automatic audit logging
 * on 403 denials, and wires {@link JwtAuthFilter} + {@link MaintenanceModeFilter}.
 */
@Configuration
@EnableMethodSecurity
public class SecurityConfig {

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http,
                                                   JwtAuthFilter jwtAuthFilter,
                                                   MaintenanceModeFilter maintenanceModeFilter,
                                                   AdminAuditService adminAuditService,
                                                   CorsConfigurationSource corsConfigurationSource) throws Exception {
        return http
                // Stateless Bearer-token API does not use cookies for auth, so CSRF tokens are unnecessary
                .csrf(AbstractHttpConfigurer::disable)
                .cors(cors -> cors.configurationSource(corsConfigurationSource))
                .headers(headers -> headers
                        // Prevent clickjacking and limit referrer leakage across origins
                        .frameOptions(frame -> frame.deny())
                        .referrerPolicy(ref -> ref.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN))
                )
                .sessionManagement(sm -> sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                        .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll()
                        .requestMatchers("/error").permitAll()
                        .requestMatchers("/api/auth/register", "/api/auth/login").permitAll()
                        // Public read-only live spectator views & public system config require no login
                        .requestMatchers(HttpMethod.GET, "/api/public/**").permitAll()
                        // Platform administration portal requires SUPPORT, MODERATOR, or SUPER_ADMIN
                        .requestMatchers("/api/admin/**").hasAnyRole("SUPPORT", "MODERATOR", "SUPER_ADMIN")
                        .anyRequest().authenticated()
                )
                // Return consistent UTF-8 JSON error payloads for 401/403 and audit unauthorized admin probes
                .exceptionHandling(ex -> ex
                        .authenticationEntryPoint((req, res, authEx) -> {
                            res.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
                            res.setContentType(MediaType.APPLICATION_JSON_VALUE);
                            res.setCharacterEncoding(StandardCharsets.UTF_8.name());
                            res.getWriter().write("{\"error\":\"Phiên đăng nhập không hợp lệ hoặc đã hết hạn.\"}");
                        })
                        .accessDeniedHandler((req, res, accessEx) -> {
                            String uri = req.getRequestURI();
                            if (uri != null && uri.startsWith("/api/admin")) {
                                adminAuditService.logUnauthorizedAccess(req);
                            }
                            res.setStatus(HttpServletResponse.SC_FORBIDDEN);
                            res.setContentType(MediaType.APPLICATION_JSON_VALUE);
                            res.setCharacterEncoding(StandardCharsets.UTF_8.name());
                            res.getWriter().write("{\"error\":\"Bạn không có quyền thực hiện thao tác này.\"}");
                        })
                )
                .addFilterBefore(jwtAuthFilter, UsernamePasswordAuthenticationFilter.class)
                .addFilterAfter(maintenanceModeFilter, JwtAuthFilter.class)
                .build();
    }

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    /**
     * Builds the CORS policy from comma-separated origin patterns (defaults to localhost and LAN IPs
     * for easy mobile testing on the same Wi-Fi network).
     */
    @Bean
    public CorsConfigurationSource corsConfigurationSource(
            @Value("${app.cors.allowed-origins:http://localhost:*,http://127.0.0.1:*,http://192.168.*:*}") String allowedOrigins) {
        CorsConfiguration config = new CorsConfiguration();
        // Trim whitespace and trailing slashes so env vars like "https://app.vercel.app/" match browser Origin headers
        config.setAllowedOriginPatterns(Arrays.stream(allowedOrigins.split(","))
                .map(String::trim)
                .map(o -> o.replaceAll("/+$", ""))
                .filter(o -> !o.isEmpty())
                .toList());
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        config.setAllowedHeaders(List.of("Authorization", "Content-Type"));
        config.setAllowCredentials(true);
        // Cache CORS preflight OPTIONS responses for 24h so cross-origin clicks don't pay 2x RTT
        config.setMaxAge(86400L);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);
        return source;
    }
}
