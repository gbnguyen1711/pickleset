package com.pickleset.security;

import com.pickleset.domain.Enums;
import com.pickleset.domain.User;
import com.pickleset.repository.UserRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Short-TTL in-memory cache for per-request JWT authentication state ({@code tokenVersion},
 * {@code status}, {@code systemRole}). Eliminates a remote PostgreSQL round-trip on every API
 * request while preserving immediate revocation via explicit {@link #evict(Long)} calls on
 * password changes, suspensions, role updates, and force-logouts.
 */
@Component
public class UserAuthCache {
    private static final int MAX_ENTRIES = 2000;

    public record CachedUserAuth(
            Long userId,
            String email,
            int tokenVersion,
            Enums.UserStatus status,
            Enums.SystemRole systemRole,
            long expiresAtMs
    ) {}

    private final UserRepository userRepository;
    private final long ttlMs;
    private final ConcurrentHashMap<Long, CachedUserAuth> cache = new ConcurrentHashMap<>();

    public UserAuthCache(
            UserRepository userRepository,
            @Value("${app.cache.auth-ttl-ms:20000}") long ttlMs) {
        this.userRepository = userRepository;
        this.ttlMs = Math.max(0L, ttlMs);
    }

    public Optional<CachedUserAuth> findByUserId(Long userId) {
        if (userId == null) {
            return Optional.empty();
        }
        long now = System.currentTimeMillis();
        if (ttlMs > 0) {
            CachedUserAuth hit = cache.get(userId);
            if (hit != null && hit.expiresAtMs() > now) {
                return Optional.of(hit);
            }
        }

        Optional<User> opt = userRepository.findById(userId);
        if (opt.isEmpty()) {
            cache.remove(userId);
            return Optional.empty();
        }

        User u = opt.get();
        Enums.SystemRole role = u.getSystemRole() != null ? u.getSystemRole() : Enums.SystemRole.USER;
        CachedUserAuth snapshot = new CachedUserAuth(
                u.getId(),
                u.getEmail(),
                u.getTokenVersion(),
                u.getStatus(),
                role,
                now + ttlMs
        );
        if (ttlMs > 0) {
            if (cache.size() >= MAX_ENTRIES) {
                cache.clear();
            }
            cache.put(userId, snapshot);
        }
        return Optional.of(snapshot);
    }

    /** Immediately removes a user's cached auth state after password, status, or role mutations. */
    public void evict(Long userId) {
        if (userId != null) {
            cache.remove(userId);
        }
    }
}
