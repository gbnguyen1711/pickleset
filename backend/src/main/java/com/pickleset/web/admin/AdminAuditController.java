package com.pickleset.web.admin;

import com.pickleset.domain.AdminAuditLog;
import com.pickleset.repository.AdminAuditLogRepository;
import com.pickleset.security.AdminRateLimiter;
import com.pickleset.web.admin.AdminDtos.AdminAuditLogView;
import com.pickleset.web.admin.AdminDtos.PageResponse;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Read-only audit log endpoints ({@code SUPER_ADMIN} only), supporting paginated filtering
 * and UTF-8 BOM CSV export with spreadsheet formula-injection protection.
 */
@RestController
@RequestMapping("/api/admin/audit-logs")
public class AdminAuditController {
    private static final int MAX_PAGE_SIZE = 100;
    private static final int MAX_EXPORT_ROWS = 5_000;

    private final AdminAuditLogRepository auditLogRepository;
    private final AdminRateLimiter rateLimiter;

    public AdminAuditController(AdminAuditLogRepository auditLogRepository, AdminRateLimiter rateLimiter) {
        this.auditLogRepository = auditLogRepository;
        this.rateLimiter = rateLimiter;
    }

    @GetMapping
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public PageResponse<AdminAuditLogView> listLogs(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "30") int size,
            @RequestParam(required = false) String action,
            @RequestParam(required = false) String actorEmail,
            HttpServletRequest httpReq) {
        rateLimiter.checkRead(httpReq);
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(MAX_PAGE_SIZE, size));

        Page<AdminAuditLog> result = auditLogRepository.searchLogs(
                action != null ? action.trim() : null,
                actorEmail != null ? actorEmail.trim() : null,
                PageRequest.of(safePage, safeSize)
        );
        List<AdminAuditLogView> items = result.getContent().stream().map(this::toView).toList();
        return new PageResponse<>(items, result.getNumber(), result.getSize(),
                result.getTotalElements(), result.getTotalPages());
    }

    @GetMapping("/export")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public ResponseEntity<byte[]> exportCsv(
            @RequestParam(required = false) String action,
            @RequestParam(required = false) String actorEmail,
            HttpServletRequest httpReq) {
        rateLimiter.checkRead(httpReq);
        List<AdminAuditLog> rows = auditLogRepository.searchLogs(
                action != null ? action.trim() : null,
                actorEmail != null ? actorEmail.trim() : null,
                PageRequest.of(0, MAX_EXPORT_ROWS)
        ).getContent();

        StringBuilder sb = new StringBuilder();
        // UTF-8 BOM ensures Excel opens Vietnamese diacritics cleanly without mojibake
        sb.append('\uFEFF');
        sb.append("ID,CreatedAt,ActorEmail,ActorRole,Action,TargetType,TargetId,Reason,IpAddress,ChangesJson\r\n");
        for (AdminAuditLog row : rows) {
            sb.append(csvCell(String.valueOf(row.getId()))).append(',')
              .append(csvCell(row.getCreatedAt() != null ? row.getCreatedAt().toString() : "")).append(',')
              .append(csvCell(row.getActorEmail())).append(',')
              .append(csvCell(row.getActorRole())).append(',')
              .append(csvCell(row.getAction())).append(',')
              .append(csvCell(row.getTargetType())).append(',')
              .append(csvCell(row.getTargetId())).append(',')
              .append(csvCell(row.getReason())).append(',')
              .append(csvCell(row.getIpAddress())).append(',')
              .append(csvCell(row.getChangesJson())).append("\r\n");
        }

        byte[] bytes = sb.toString().getBytes(StandardCharsets.UTF_8);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"pickleset-audit-logs.csv\"")
                .contentType(MediaType.parseMediaType("text/csv; charset=UTF-8"))
                .body(bytes);
    }

    private AdminAuditLogView toView(AdminAuditLog l) {
        return new AdminAuditLogView(
                l.getId(), l.getActorId(), l.getActorEmail(), l.getActorRole(),
                l.getAction(), l.getTargetType(), l.getTargetId(), l.getChangesJson(),
                l.getReason(), l.getIpAddress(), l.getUserAgent(), l.getCreatedAt()
        );
    }

    /** Escapes CSV values per RFC 4180 and neutralizes leading formula triggers (=, +, -, @). */
    private static String csvCell(String raw) {
        if (raw == null) return "";
        String val = raw;
        if (!val.isEmpty()) {
            char first = val.charAt(0);
            if (first == '=' || first == '+' || first == '-' || first == '@') {
                val = "'" + val;
            }
        }
        return "\"" + val.replace("\"", "\"\"") + "\"";
    }
}
