package com.pickleset.web;

import com.pickleset.service.SessionService;
import com.pickleset.web.SessionDtos.SessionDetailResponse;
import org.springframework.web.bind.annotation.*;

/**
 * Unauthenticated read-only REST controller for live spectator views.
 * Permitted without a JWT in {@link com.pickleset.security.SecurityConfig}; exposes session
 * courts, matches, and leaderboard by the session's random 12-character {@code publicCode}.
 */
@RestController
@RequestMapping("/api/public")
public class PublicSessionController {
    private final SessionService sessionService;

    public PublicSessionController(SessionService sessionService) {
        this.sessionService = sessionService;
    }

    @GetMapping("/sessions/{publicCode}")
    public SessionDetailResponse getPublicSession(@PathVariable String publicCode) {
        return sessionService.getPublicSessionDetail(publicCode);
    }
}
