package com.pickleset.web;

import com.pickleset.service.SessionService;
import com.pickleset.web.SessionDtos.*;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * Authenticated REST controller exposing all session management and live-court operations:
 * session CRUD/batch deletion, participant check-in and status updates, pairing generation,
 * match completion/scoring/undo/player-swap, and session end/reset.
 * Delegates all business rules, locking, and club RBAC checks to {@link SessionService}.
 */
@RestController
@RequestMapping("/api")
public class SessionController {
    private final SessionService sessionService;

    public SessionController(SessionService sessionService) {
        this.sessionService = sessionService;
    }

    @GetMapping("/clubs/{clubId}/sessions")
    public List<SessionSummaryResponse> listSessions(@PathVariable Long clubId) {
        return sessionService.listClubSessions(clubId);
    }

    @PostMapping("/clubs/{clubId}/sessions")
    public SessionDetailResponse createSession(@PathVariable Long clubId,
                                               @Valid @RequestBody CreateSessionRequest req) {
        return sessionService.createSession(clubId, req);
    }

    // Uses POST instead of DELETE with a body for maximum proxy/client compatibility
    @PostMapping("/clubs/{clubId}/sessions/delete-batch")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteSessions(@PathVariable Long clubId,
                               @Valid @RequestBody DeleteSessionsRequest req) {
        sessionService.deleteSessions(clubId, req.sessionIds());
    }

    @DeleteMapping("/clubs/{clubId}/sessions")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteAllSessions(@PathVariable Long clubId) {
        sessionService.deleteAllClubSessions(clubId);
    }

    @GetMapping("/sessions/{sessionId}")
    public SessionDetailResponse getSession(@PathVariable Long sessionId) {
        return sessionService.getSessionDetail(sessionId);
    }

    @PostMapping("/sessions/{sessionId}/participants")
    public SessionDetailResponse addParticipant(@PathVariable Long sessionId,
                                                @Valid @RequestBody AddParticipantRequest req) {
        return sessionService.addParticipant(sessionId, req);
    }

    @PatchMapping("/sessions/{sessionId}/participants/{playerId}")
    public SessionDetailResponse updateParticipant(@PathVariable Long sessionId,
                                                   @PathVariable Long playerId,
                                                   @Valid @RequestBody UpdateParticipantRequest req) {
        return sessionService.updateParticipant(sessionId, playerId, req);
    }

    @PostMapping("/sessions/{sessionId}/attendance")
    public SessionDetailResponse updateAttendance(@PathVariable Long sessionId,
                                                  @Valid @RequestBody UpdateAttendanceRequest req) {
        return sessionService.updateAttendance(sessionId, req);
    }

    @PostMapping("/sessions/{sessionId}/matches/{matchId}/cancel")
    public SessionDetailResponse cancelMatch(@PathVariable Long sessionId,
                                             @PathVariable Long matchId,
                                             @RequestBody(required = false) CancelMatchRequest req) {
        boolean countMatch = req != null && req.countMatch();
        return sessionService.cancelMatch(sessionId, matchId, countMatch);
    }

    @PostMapping("/sessions/{sessionId}/generate")
    public SessionDetailResponse generateMatches(@PathVariable Long sessionId) {
        return sessionService.generateMatches(sessionId);
    }

    @PostMapping("/sessions/{sessionId}/courts")
    public SessionDetailResponse addCourt(@PathVariable Long sessionId,
                                          @Valid @RequestBody(required = false) AddCourtRequest req) {
        return sessionService.addCourt(sessionId, req);
    }

    @PatchMapping("/sessions/{sessionId}/courts/{courtId}")
    public SessionDetailResponse updateCourtState(@PathVariable Long sessionId,
                                                  @PathVariable Long courtId,
                                                  @Valid @RequestBody UpdateCourtStateRequest req) {
        return sessionService.updateCourtState(sessionId, courtId, req);
    }

    @PostMapping("/sessions/{sessionId}/matches/{matchId}/complete")
    public SessionDetailResponse completeMatch(@PathVariable Long sessionId,
                                               @PathVariable Long matchId,
                                               @Valid @RequestBody(required = false) CompleteMatchRequest req) {
        return sessionService.completeMatch(sessionId, matchId, req);
    }

    @PatchMapping("/sessions/{sessionId}/matches/{matchId}/score")
    public SessionDetailResponse updateScore(@PathVariable Long sessionId,
                                             @PathVariable Long matchId,
                                             @Valid @RequestBody UpdateScoreRequest req) {
        return sessionService.updateScore(sessionId, matchId, req);
    }

    @PostMapping("/sessions/{sessionId}/matches/{matchId}/undo")
    public SessionDetailResponse undoMatch(@PathVariable Long sessionId, @PathVariable Long matchId) {
        return sessionService.undoMatch(sessionId, matchId);
    }

    @PostMapping("/sessions/{sessionId}/matches/{matchId}/swap")
    public SessionDetailResponse swapPlayer(@PathVariable Long sessionId,
                                            @PathVariable Long matchId,
                                            @Valid @RequestBody SwapPlayerRequest req) {
        return sessionService.swapPlayer(sessionId, matchId, req);
    }

    @PostMapping("/sessions/{sessionId}/end")
    public SessionDetailResponse endSession(@PathVariable Long sessionId) {
        return sessionService.endSession(sessionId);
    }

    @PostMapping("/sessions/{sessionId}/reset")
    public SessionDetailResponse resetSession(@PathVariable Long sessionId) {
        return sessionService.resetSession(sessionId);
    }
}
