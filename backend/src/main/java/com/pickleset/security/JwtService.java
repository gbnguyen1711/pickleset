package com.pickleset.security;

import com.pickleset.domain.Enums;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.util.Date;

/**
 * Issues and verifies HMAC-SHA signed JSON Web Tokens (JWT) for stateless authentication.
 * Each token embeds the user's ID (subject), email, and {@code tv} (tokenVersion) claim
 * to support instant server-side token revocation without maintaining a token blacklist.
 * Platform {@link Enums.SystemRole} is intentionally resolved from the database on every request
 * by {@link JwtAuthFilter} rather than trusted from JWT claims.
 */
@Service
public class JwtService {
    private final SecretKey key;
    private final long expirationMs;

    public JwtService(
            @Value("${app.jwt.secret}") String secret,
            @Value("${app.jwt.expiration-ms}") long expirationMs) {
        this.key = Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8));
        this.expirationMs = expirationMs;
    }

    /** Generates a signed JWT embedding user identity and current {@code tokenVersion}. */
    public String generateToken(Long userId, String email, int tokenVersion) {
        Date now = new Date();
        return Jwts.builder()
                .subject(String.valueOf(userId))
                .claim("email", email)
                .claim("tv", tokenVersion)
                .issuedAt(now)
                .expiration(new Date(now.getTime() + expirationMs))
                .signWith(key)
                .compact();
    }

    /** Verifies signature and expiration, returning the parsed {@link AuthPrincipal}. */
    public AuthPrincipal parseToken(String token) {
        Claims claims = Jwts.parser()
                .verifyWith(key)
                .build()
                .parseSignedClaims(token)
                .getPayload();
        Long userId = Long.parseLong(claims.getSubject());
        String email = claims.get("email", String.class);
        Integer tv = claims.get("tv", Integer.class);
        return new AuthPrincipal(userId, email, tv != null ? tv : 0, Enums.SystemRole.USER);
    }

    /** Authenticated principal stored in Spring Security's SecurityContext after DB verification. */
    public record AuthPrincipal(Long userId, String email, int tokenVersion, Enums.SystemRole systemRole) {
        public AuthPrincipal(Long userId, String email, int tokenVersion) {
            this(userId, email, tokenVersion, Enums.SystemRole.USER);
        }
    }
}
