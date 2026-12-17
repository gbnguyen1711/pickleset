package com.pickleset.service.admin;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pickleset.domain.AdminAuditLog;
import com.pickleset.repository.AdminAuditLogRepository;
import com.pickleset.security.JwtService;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Append-only audit service recording all administrative mutations and unauthorized access
 * attempts against {@code /api/admin/**}. Uses {@link Propagation#REQUIRES_NEW} so security
 * events are persisted even if the outer request transaction rolls back or fails authorization.
 */
@Service
public class AdminAuditService {
    private static final Logger log = LoggerFactory.getLogger(AdminAuditService.class);

    private final AdminAuditLogRepository auditLogRepository;
    private final ObjectMapper objectMapper;

    public AdminAuditService(AdminAuditLogRepository auditLogRepository, ObjectMapper objectMapper) {
        this.auditLogRepository = auditLogRepository;
        this.objectMapper = objectMapper;
    }

    /** Records an authenticated administrative mutation with optional before/after snapshots. */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void logAction(String action, String targetType, String targetId,
                          Object before, Object after, String reason, HttpServletRequest request) {
        JwtService.AuthPrincipal actor = currentPrincipalOrNull();
        AdminAuditLog entry = new AdminAuditLog();
        if (actor != null) {
            entry.setActorId(actor.userId());
            entry.setActorEmail(actor.email());
            entry.setActorRole(actor.systemRole() != null ? actor.systemRole().name() : "USER");
        } else {
            entry.setActorRole("SYSTEM");
        }
        entry.setAction(action);
        entry.setTargetType(targetType);
        entry.setTargetId(targetId);
        entry.setChangesJson(serializeChanges(before, after));
        entry.setReason(truncate(reason, 240));
        if (request != null) {
            entry.setIpAddress(truncate(extractClientIp(request), 64));
            entry.setUserAgent(truncate(request.getHeader("User-Agent"), 255));
        }
        auditLogRepository.save(entry);
    }

    /** Records a 403 unauthorized access attempt against an {@code /api/admin/**} endpoint. */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void logUnauthorizedAccess(HttpServletRequest request) {
        try {
            JwtService.AuthPrincipal actor = currentPrincipalOrNull();
            AdminAuditLog entry = new AdminAuditLog();
            if (actor != null) {
                entry.setActorId(actor.userId());
                entry.setActorEmail(actor.email());
                entry.setActorRole(actor.systemRole() != null ? actor.systemRole().name() : "USER");
            } else {
                entry.setActorRole("ANONYMOUS");
            }
            entry.setAction("UNAUTHORIZED_ADMIN_ACCESS");
            entry.setTargetType("ADMIN_ENDPOINT");
            String path = request != null ? request.getRequestURI() : "/api/admin";
            entry.setTargetId(truncate(path, 64));
            if (request != null) {
                entry.setReason(truncate(request.getMethod() + " " + path, 240));
                entry.setIpAddress(truncate(extractClientIp(request), 64));
                entry.setUserAgent(truncate(request.getHeader("User-Agent"), 255));
            }
            auditLogRepository.save(entry);
        } catch (Exception ex) {
            log.warn("Failed to persist UNAUTHORIZED_ADMIN_ACCESS audit entry: {}", ex.getMessage());
        }
    }

    private JwtService.AuthPrincipal currentPrincipalOrNull() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof JwtService.AuthPrincipal principal) {
            return principal;
        }
        return null;
    }

    private String serializeChanges(Object before, Object after) {
        if (before == null && after == null) {
            return null;
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        if (before != null) payload.put("before", before);
        if (after != null) payload.put("after", after);
        try {
            return objectMapper.writeValueAsString(payload);
        } catch (JsonProcessingException e) {
            log.warn("Failed to serialize audit changes: {}", e.getMessage());
            return null;
        }
    }

    public static String extractClientIp(HttpServletRequest req) {
        String xff = req.getHeader("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            return xff.split(",")[0].trim();
        }
        return req.getRemoteAddr() != null ? req.getRemoteAddr() : "unknown";
    }

    private static String truncate(String value, int maxLen) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.length() <= maxLen ? trimmed : trimmed.substring(0, maxLen);
    }
}
