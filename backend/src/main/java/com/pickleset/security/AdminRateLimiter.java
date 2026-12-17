package com.pickleset.security;

import com.pickleset.service.admin.AdminAuditService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Dedicated fixed-window rate limiter for {@code /api/admin/**} endpoints, completely isolated from
 * {@link AuthRateLimiter}. Enforces 60 read requests/minute and 20 write requests/minute per
 * {@code (userId + clientIp)} pair to prevent admin API scraping or runaway automation.
 */
@Component
public class AdminRateLimiter {
    private static final int MAX_READ_PER_MINUTE = 60;
    private static final int MAX_WRITE_PER_MINUTE = 20;
    private static final long WINDOW_MS = 60_000L;
    private static final String CHECKED_ATTR = "pickleset.admin.ratelimit.checked";

    private record Bucket(int count, long windowStart) {}
    private final Map<String, Bucket> buckets = new ConcurrentHashMap<>();

    public void checkRead(HttpServletRequest req) {
        check(req, "R", MAX_READ_PER_MINUTE);
    }

    public void checkWrite(HttpServletRequest req) {
        check(req, "W", MAX_WRITE_PER_MINUTE);
    }

    /** Automatically classifies GET/HEAD/OPTIONS as READ and mutating methods as WRITE. */
    public void checkRequest(HttpServletRequest req) {
        String method = req.getMethod();
        boolean isRead = "GET".equalsIgnoreCase(method)
                || "HEAD".equalsIgnoreCase(method)
                || "OPTIONS".equalsIgnoreCase(method);
        if (isRead) {
            checkRead(req);
        } else {
            checkWrite(req);
        }
    }

    private void check(HttpServletRequest req, String tier, int limit) {
        if (req != null && Boolean.TRUE.equals(req.getAttribute(CHECKED_ATTR))) {
            return;
        }
        if (req != null) {
            req.setAttribute(CHECKED_ATTR, Boolean.TRUE);
        }
        String actorKey = resolveActorKey(req);
        String bucketKey = tier + ":" + actorKey;
        long now = System.currentTimeMillis();

        if (buckets.size() > 5_000) {
            buckets.entrySet().removeIf(e -> now - e.getValue().windowStart() > WINDOW_MS);
        }

        Bucket updated = buckets.compute(bucketKey, (k, existing) -> {
            if (existing == null || now - existing.windowStart() > WINDOW_MS) {
                return new Bucket(1, now);
            }
            return new Bucket(existing.count() + 1, existing.windowStart());
        });

        if (updated.count() > limit) {
            throw new TooManyRequestsException("Thao tác quản trị quá nhanh. Vui lòng đợi ít giây rồi thử lại.");
        }
    }

    private String resolveActorKey(HttpServletRequest req) {
        Long userId = null;
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof JwtService.AuthPrincipal principal) {
            userId = principal.userId();
        }
        String ip = req != null ? AdminAuditService.extractClientIp(req) : "unknown";
        return (userId != null ? userId : "anon") + ":" + ip;
    }

    /** Thrown when an admin client exceeds the allowed read/write rate; mapped to HTTP 429. */
    public static class TooManyRequestsException extends RuntimeException {
        public TooManyRequestsException(String message) {
            super(message);
        }
    }
}
