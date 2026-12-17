package com.pickleset.web.admin;

import com.pickleset.security.AdminRateLimiter;
import com.pickleset.service.admin.AdminClubService;
import com.pickleset.web.admin.AdminDtos.*;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

/**
 * Administrative endpoints for inspecting clubs, transferring club ownership, force-closing
 * stale LIVE sessions, and deleting test/spam clubs safely.
 */
@RestController
@RequestMapping("/api/admin")
public class AdminClubController {
    private final AdminClubService clubService;
    private final AdminRateLimiter rateLimiter;

    public AdminClubController(AdminClubService clubService, AdminRateLimiter rateLimiter) {
        this.clubService = clubService;
        this.rateLimiter = rateLimiter;
    }

    @GetMapping("/clubs")
    @PreAuthorize("hasAnyRole('SUPPORT', 'MODERATOR', 'SUPER_ADMIN')")
    public PageResponse<AdminClubSummary> listClubs(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) String search,
            HttpServletRequest httpReq) {
        rateLimiter.checkRead(httpReq);
        return clubService.listClubs(page, size, search);
    }

    @GetMapping("/clubs/{id}")
    @PreAuthorize("hasAnyRole('SUPPORT', 'MODERATOR', 'SUPER_ADMIN')")
    public AdminClubDetailResponse getClubDetail(@PathVariable Long id, HttpServletRequest httpReq) {
        rateLimiter.checkRead(httpReq);
        return clubService.getClubDetail(id);
    }

    @PatchMapping("/clubs/{id}/transfer-owner")
    @PreAuthorize("hasAnyRole('MODERATOR', 'SUPER_ADMIN')")
    public AdminClubDetailResponse transferOwner(@PathVariable Long id,
                                                 @Valid @RequestBody TransferClubOwnerRequest req,
                                                 HttpServletRequest httpReq) {
        rateLimiter.checkWrite(httpReq);
        return clubService.transferOwner(id, req, httpReq);
    }

    @PostMapping("/sessions/{sessionId}/force-close")
    @PreAuthorize("hasAnyRole('MODERATOR', 'SUPER_ADMIN')")
    public ClubSessionItem forceCloseSession(@PathVariable Long sessionId, HttpServletRequest httpReq) {
        rateLimiter.checkWrite(httpReq);
        return clubService.forceCloseSession(sessionId, httpReq);
    }

    @DeleteMapping("/clubs/{id}")
    @PreAuthorize("hasAnyRole('MODERATOR', 'SUPER_ADMIN')")
    public ResponseEntity<Void> deleteClub(@PathVariable Long id, HttpServletRequest httpReq) {
        rateLimiter.checkWrite(httpReq);
        clubService.deleteClub(id, httpReq);
        return ResponseEntity.noContent().build();
    }
}
