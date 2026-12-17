package com.pickleset.security;

import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * In-memory fixed-window rate limiter protecting authentication endpoints (login/register)
 * against brute-force and credential-stuffing attacks.
 * Tracks per-client request counts in a thread-safe map keyed by client IP and/or endpoint.
 */
@Component
public class AuthRateLimiter {
    private static final int MAX_ATTEMPTS = 15;
    private static final long WINDOW_MS = 60_000L;

    private record Bucket(int count, long windowStart) {}
    private final Map<String, Bucket> buckets = new ConcurrentHashMap<>();

    /**
     * Records an attempt for {@code key} and throws {@link TooManyRequestsException} (HTTP 429)
     * if more than {@value #MAX_ATTEMPTS} attempts occur within a 60-second window.
     */
    public void checkAllowed(String key) {
        long now = System.currentTimeMillis();
        // Lazy eviction prevents unbounded memory growth under distributed IP scans
        if (buckets.size() > 5_000) {
            buckets.entrySet().removeIf(e -> now - e.getValue().windowStart() > WINDOW_MS);
        }
        // Atomic bucket update resets the counter once the current 60s window expires
        Bucket updated = buckets.compute(key, (k, existing) -> {
            if (existing == null || now - existing.windowStart() > WINDOW_MS) {
                return new Bucket(1, now);
            }
            return new Bucket(existing.count() + 1, existing.windowStart());
        });
        if (updated.count() > MAX_ATTEMPTS) {
            throw new TooManyRequestsException("Quá nhiều lần thử đăng nhập. Vui lòng đợi 1 phút rồi thử lại.");
        }
    }

    /** Thrown when a client exceeds the allowed authentication attempt rate; mapped to HTTP 429. */
    public static class TooManyRequestsException extends RuntimeException {
        public TooManyRequestsException(String message) {
            super(message);
        }
    }
}
