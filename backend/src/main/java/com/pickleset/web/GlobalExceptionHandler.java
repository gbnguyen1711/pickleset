package com.pickleset.web;

import com.pickleset.security.AdminRateLimiter;
import com.pickleset.security.AuthRateLimiter;
import com.pickleset.service.admin.AdminAuditService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.util.Map;

/**
 * Centralized REST exception handler that translates domain, security, validation, and database
 * exceptions into uniform JSON {@code {"error": "<Vietnamese message>"}} responses with semantic HTTP codes:
 * 429 (rate limit), 400 (bad input / bean validation), 403 (forbidden + admin audit logging),
 * 409 (conflict / constraint violation), 503 (maintenance), and 500 (unexpected server error).
 */
@RestControllerAdvice
public class GlobalExceptionHandler {
    private final AdminAuditService adminAuditService;

    public GlobalExceptionHandler(AdminAuditService adminAuditService) {
        this.adminAuditService = adminAuditService;
    }

    @ExceptionHandler({
            AuthRateLimiter.TooManyRequestsException.class,
            AdminRateLimiter.TooManyRequestsException.class
    })
    public ResponseEntity<Map<String, String>> handleRateLimit(RuntimeException ex) {
        return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS).body(Map.of("error", ex.getMessage()));
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    public ResponseEntity<Map<String, String>> handleDataIntegrity(DataIntegrityViolationException ex) {
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(Map.of("error", "Dữ liệu đang được sử dụng hoặc bị trùng lặp."));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Map<String, String>> handleBadRequest(IllegalArgumentException ex) {
        return ResponseEntity.badRequest().body(Map.of("error", ex.getMessage()));
    }

    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<Map<String, String>> handleConflict(IllegalStateException ex) {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("error", ex.getMessage()));
    }

    /**
     * Handles both manual {@link AccessDeniedException} throws and Spring Security {@code @PreAuthorize}
     * {@code AuthorizationDeniedException}s. Automatically records {@code UNAUTHORIZED_ADMIN_ACCESS}
     * when a staff member attempts a higher-privilege action on {@code /api/admin/**}.
     */
    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<Map<String, String>> handleForbidden(AccessDeniedException ex, HttpServletRequest req) {
        if (req != null && req.getRequestURI() != null && req.getRequestURI().startsWith("/api/admin")) {
            adminAuditService.logUnauthorizedAccess(req);
        }
        String rawMsg = ex.getMessage();
        String msg = (rawMsg == null || rawMsg.isBlank() || "Access Denied".equalsIgnoreCase(rawMsg))
                ? "Bạn không có quyền thực hiện thao tác này."
                : rawMsg;
        return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", msg));
    }

    /** Surfaces the first bean-validation field error message cleanly instead of a verbose Spring trace. */
    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<Map<String, String>> handleValidation(MethodArgumentNotValidException ex) {
        String message = ex.getBindingResult().getFieldErrors().stream()
                .findFirst()
                .map(err -> err.getDefaultMessage() != null ? err.getDefaultMessage() : "Dữ liệu không hợp lệ.")
                .orElse("Dữ liệu không hợp lệ.");
        return ResponseEntity.badRequest().body(Map.of("error", message));
    }

    /** Catch-all fallback that hides internal stack traces from clients while returning a friendly message. */
    @ExceptionHandler(Exception.class)
    public ResponseEntity<Map<String, String>> handleUnexpected(Exception ex) {
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(Map.of("error", "Đã xảy ra lỗi hệ thống. Vui lòng thử lại."));
    }
}
