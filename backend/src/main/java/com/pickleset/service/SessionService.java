package com.pickleset.service;

import com.pickleset.domain.*;
import com.pickleset.repository.*;
import com.pickleset.security.ClubAuthorizationService;
import com.pickleset.web.SessionDtos.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Core orchestration service for single-court club play sessions (4-10 players).
 * Manages session creation (with deferred check-in), attendance tracking, latecomer
 * {@code maxEff} virtual match offsets, >15-minute Vietnam-time late badges, active-court
 * early-leave protection, Golden Cycle + Infinite Loop match scheduling, cancellation,
 * scoring, undo, and session retention (10 most recent sessions per club).
 */
@Service
public class SessionService {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final int MAX_RECENT_SESSIONS_PER_CLUB = 10;
    private static final int MIN_PLAYERS = PairingEngine.MIN_PLAYERS;
    private static final int MAX_PLAYERS = PairingEngine.MAX_PLAYERS;
    private static final long LATE_THRESHOLD_SECONDS = 15L * 60L;
    private static final ZoneId VIETNAM_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

    private final ClubRepository clubRepository;
    private final PlayerRepository playerRepository;
    private final SessionRepository sessionRepository;
    private final CourtRepository courtRepository;
    private final SessionPlayerRepository sessionPlayerRepository;
    private final MatchRepository matchRepository;
    private final PairingEngine pairingEngine;
    private final ClubAuthorizationService authService;

    public SessionService(ClubRepository clubRepository, PlayerRepository playerRepository,
                          SessionRepository sessionRepository, CourtRepository courtRepository,
                          SessionPlayerRepository sessionPlayerRepository, MatchRepository matchRepository,
                          PairingEngine pairingEngine, ClubAuthorizationService authService) {
        this.clubRepository = clubRepository;
        this.playerRepository = playerRepository;
        this.sessionRepository = sessionRepository;
        this.courtRepository = courtRepository;
        this.sessionPlayerRepository = sessionPlayerRepository;
        this.matchRepository = matchRepository;
        this.pairingEngine = pairingEngine;
        this.authService = authService;
    }

    public List<SessionSummaryResponse> listClubSessions(Long clubId) {
        authService.requireAdmin(clubId);
        return sessionRepository.findByClubIdOrderByCreatedAtDescIdDesc(clubId).stream()
                .limit(MAX_RECENT_SESSIONS_PER_CLUB)
                .map(this::toSummary)
                .toList();
    }

    @Transactional
    public SessionDetailResponse createSession(Long clubId, CreateSessionRequest req) {
        authService.requireAdmin(clubId);
        Club club = clubRepository.findById(clubId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy CLB."));

        List<Long> uniquePlayerIds = req.playerIds() != null
                ? new ArrayList<>(new LinkedHashSet<>(req.playerIds()))
                : List.of();
        if (uniquePlayerIds.size() < MIN_PLAYERS || uniquePlayerIds.size() > MAX_PLAYERS) {
            throw new IllegalArgumentException(
                    "1 sân yêu cầu tối thiểu " + MIN_PLAYERS + " và tối đa " + MAX_PLAYERS + " người chơi."
            );
        }

        List<Player> validPlayers = playerRepository.findByIdInAndClubId(uniquePlayerIds, clubId);
        if (validPlayers.size() < MIN_PLAYERS || validPlayers.size() > MAX_PLAYERS) {
            throw new IllegalArgumentException(
                    "Danh sách thành viên hợp lệ trong CLB phải từ " + MIN_PLAYERS + " đến " + MAX_PLAYERS + " người."
            );
        }

        Instant now = nowVietnamInstant();
        boolean deferCheckIn = Boolean.TRUE.equals(req.deferCheckIn());
        int targetScore = req.targetScore() != null ? req.targetScore() : 11;

        Session session = new Session();
        session.setClubId(clubId);
        session.setTitle(req.title().trim());
        session.setDurationMinutes(req.durationMinutes());
        session.setTargetScore(targetScore);
        session.setPublicCode(generatePublicCode());
        session.setStatus(Enums.SessionStatus.DRAFT);
        session.setScheduledStartAt(req.scheduledStartAt() != null ? req.scheduledStartAt() : now);
        session = sessionRepository.save(session);

        String courtName = (req.courtName() != null && !req.courtName().isBlank())
                ? req.courtName().trim()
                : "Sân 1";
        Court court = new Court();
        court.setSessionId(session.getId());
        court.setName(courtName);
        court.setDisplayOrder(1);
        courtRepository.save(court);

        List<SessionPlayer> spsToSave = new ArrayList<>(validPlayers.size());
        for (Player p : validPlayers) {
            SessionPlayer sp = new SessionPlayer();
            sp.setSessionId(session.getId());
            sp.setPlayerId(p.getId());
            sp.setStatus(deferCheckIn ? Enums.PlayerSessionStatus.ABSENT : Enums.PlayerSessionStatus.READY);
            sp.setCheckedInAt(deferCheckIn ? null : now);
            spsToSave.add(sp);
        }
        sessionPlayerRepository.saveAll(spsToSave);

        pruneOldClubSessions(clubId);
        return buildDetail(session, club);
    }

    @Transactional
    public SessionDetailResponse updateParticipant(Long sessionId, Long playerId, UpdateParticipantRequest req) {
        Session session = requireLockedAuthorizedSession(sessionId);
        if (req.status() == null) {
            return buildDetailForClubId(session);
        }
        return updateAttendance(
                sessionId,
                new UpdateAttendanceRequest(
                        List.of(new AttendanceItem(playerId, req.status())),
                        session.getStatus() == Enums.SessionStatus.LIVE
                )
        );
    }

    /**
     * Batch-updates player attendance states (ABSENT / READY / LEFT), enforces active-court
     * protection so players currently PLAYING cannot be marked LEFT/ABSENT, assigns
     * {@code fairnessOffset = maxEff} to latecomers joining a LIVE session, and rebuilds
     * queued matches with smart phase alignment.
     */
    @Transactional
    public SessionDetailResponse updateAttendance(Long sessionId, UpdateAttendanceRequest req) {
        Session session = requireLockedAuthorizedSession(sessionId);
        if (session.getStatus() == Enums.SessionStatus.ENDED) {
            throw new IllegalStateException("Buổi giao lưu đã kết thúc.");
        }

        Court court = requireSingleCourt(sessionId);
        List<SessionPlayer> allSps = sessionPlayerRepository.findBySessionId(sessionId);
        Map<Long, SessionPlayer> spByPlayerId = allSps.stream()
                .collect(Collectors.toMap(SessionPlayer::getPlayerId, Function.identity()));
        Map<Long, Player> playersById = playerRepository.findAllById(spByPlayerId.keySet()).stream()
                .collect(Collectors.toMap(Player::getId, Function.identity()));

        Set<Long> playingIds = resolvePlayingPlayerIds(sessionId);
        boolean isLiveOrStarted = session.getStatus() == Enums.SessionStatus.LIVE
                || !matchRepository.findBySessionIdOrderByRoundOrderAscIdAsc(sessionId).isEmpty();
        int maxEffBaseline = isLiveOrStarted ? computeLatecomerMaxEff(allSps, playingIds) : 0;

        Instant now = nowVietnamInstant();
        List<SessionPlayer> modified = new ArrayList<>();

        for (AttendanceItem item : req.updates()) {
            SessionPlayer sp = spByPlayerId.get(item.playerId());
            if (sp == null) {
                throw new IllegalArgumentException("Không tìm thấy người chơi trong buổi này.");
            }
            Player p = playersById.get(item.playerId());
            String pName = p != null ? p.getName() : "Người chơi";
            boolean onCourt = playingIds.contains(sp.getPlayerId());

            Enums.PlayerSessionStatus targetStatus = item.status();
            if (onCourt
                    && (targetStatus == Enums.PlayerSessionStatus.LEFT
                        || targetStatus == Enums.PlayerSessionStatus.ABSENT)) {
                throw new IllegalStateException(
                        pName + " đang đánh ở " + court.getName()
                                + " — vui lòng tick xong trận hoặc hủy cặp đấu trước."
                );
            }

            if (targetStatus == Enums.PlayerSessionStatus.ABSENT) {
                if (sp.getMatchesPlayed() > 0) {
                    throw new IllegalStateException(
                            pName + " đã tham gia đánh " + sp.getMatchesPlayed()
                                    + " trận, vui lòng chọn Về sớm thay vì Chưa tới."
                    );
                }
                if (sp.getStatus() != Enums.PlayerSessionStatus.ABSENT) {
                    sp.setStatus(Enums.PlayerSessionStatus.ABSENT);
                    sp.setCheckedInAt(null);
                    sp.setCheckedOutAt(null);
                    sp.setFairnessOffset(0);
                    modified.add(sp);
                }
            } else if (targetStatus == Enums.PlayerSessionStatus.READY) {
                Enums.PlayerSessionStatus prev = sp.getStatus();
                if (prev == Enums.PlayerSessionStatus.ABSENT) {
                    sp.setCheckedInAt(now);
                    sp.setCheckedOutAt(null);
                    if (isLiveOrStarted) {
                        sp.setFairnessOffset(Math.max(0, maxEffBaseline - sp.getMatchesPlayed()));
                    }
                    sp.setStatus(onCourt ? Enums.PlayerSessionStatus.PLAYING : Enums.PlayerSessionStatus.READY);
                    modified.add(sp);
                } else if (prev == Enums.PlayerSessionStatus.LEFT || prev == Enums.PlayerSessionStatus.RESTING) {
                    if (sp.getCheckedInAt() == null) {
                        sp.setCheckedInAt(now);
                    }
                    sp.setCheckedOutAt(null);
                    if (isLiveOrStarted) {
                        sp.setFairnessOffset(Math.max(sp.getFairnessOffset(), Math.max(0, maxEffBaseline - sp.getMatchesPlayed())));
                    }
                    sp.setStatus(onCourt ? Enums.PlayerSessionStatus.PLAYING : Enums.PlayerSessionStatus.READY);
                    modified.add(sp);
                } else if (sp.getCheckedInAt() == null) {
                    sp.setCheckedInAt(now);
                    modified.add(sp);
                }
            } else if (targetStatus == Enums.PlayerSessionStatus.LEFT) {
                if (sp.getStatus() == Enums.PlayerSessionStatus.ABSENT) {
                    throw new IllegalStateException(pName + " chưa có mặt tại sân nên không thể chọn Về sớm.");
                }
                if (sp.getStatus() != Enums.PlayerSessionStatus.LEFT) {
                    if (sp.getCheckedInAt() == null) {
                        sp.setCheckedInAt(now);
                    }
                    sp.setStatus(Enums.PlayerSessionStatus.LEFT);
                    sp.setCheckedOutAt(now);
                    modified.add(sp);
                }
            }
        }

        if (!modified.isEmpty()) {
            sessionPlayerRepository.saveAll(modified);
            sessionPlayerRepository.flush();
        }

        if (req.regenerateQueue() && session.getStatus() == Enums.SessionStatus.LIVE) {
            rebuildQueueInternal(session, court, false);
            ensureActiveMatchPlaying(session, court);
        }

        return buildDetailForClubId(session);
    }

    @Transactional
    public SessionDetailResponse generateMatches(Long sessionId) {
        Session session = requireLockedAuthorizedSession(sessionId);
        if (session.getStatus() == Enums.SessionStatus.ENDED) {
            throw new IllegalStateException("Buổi giao lưu đã kết thúc, không thể xếp thêm lịch.");
        }
        Court court = requireSingleCourt(sessionId);
        rebuildQueueInternal(session, court, true);
        ensureActiveMatchPlaying(session, court);
        topUpInfiniteQueueIfNeeded(session, court);
        session.setStatus(Enums.SessionStatus.LIVE);
        sessionRepository.save(session);
        return buildDetailForClubId(session);
    }

    /**
     * Cancels and permanently deletes a match (no undo).
     * When {@code countMatch} is true, awards {@code +1 matchesPlayed} to all 4 participants
     * without recording scores or affecting win/loss/MVP stats; otherwise discards the match
     * without changing match counts and re-aligns the upcoming queue cleanly.
     */
    @Transactional
    public SessionDetailResponse cancelMatch(Long sessionId, Long matchId, boolean countMatch) {
        Session session = requireLockedAuthorizedSession(sessionId);
        Match match = matchRepository.findById(matchId)
                .filter(m -> m.getSessionId().equals(sessionId))
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy trận đấu."));

        if (match.getStatus() == Enums.MatchStatus.COMPLETED) {
            throw new IllegalStateException("Không thể hủy trận đấu đã hoàn thành.");
        }

        boolean wasPlaying = match.getStatus() == Enums.MatchStatus.PLAYING;
        List<Long> pids = List.of(
                match.getTeamAP1Id(), match.getTeamAP2Id(), match.getTeamBP1Id(), match.getTeamBP2Id()
        );

        Instant now = Instant.now();
        List<SessionPlayer> sps = sessionPlayerRepository.findBySessionIdAndPlayerIdIn(sessionId, pids);
        for (SessionPlayer sp : sps) {
            if (countMatch) {
                sp.setMatchesPlayed(sp.getMatchesPlayed() + 1);
                sp.setLastPlayedAt(now);
            }
            if (wasPlaying && sp.getStatus() == Enums.PlayerSessionStatus.PLAYING) {
                sp.setStatus(Enums.PlayerSessionStatus.READY);
            }
        }
        sessionPlayerRepository.saveAll(sps);

        matchRepository.delete(match);
        matchRepository.flush();

        Court court = requireSingleCourt(sessionId);
        if (wasPlaying) {
            if (countMatch) {
                if (!promoteFirstQueuedMatch(sessionId, court.getId())) {
                    rebuildQueueInternal(session, court, false);
                    ensureActiveMatchPlaying(session, court);
                }
            } else {
                // Match discarded without incrementing counts -> rebuild queue so those 4 stay fair
                rebuildQueueInternal(session, court, false);
                ensureActiveMatchPlaying(session, court);
            }
            topUpInfiniteQueueIfNeeded(session, court);
        } else {
            topUpInfiniteQueueIfNeeded(session, court);
        }
        return buildDetailForClubId(session);
    }

    @Transactional
    public SessionDetailResponse completeMatch(Long sessionId, Long matchId, CompleteMatchRequest req) {
        Session session = requireLockedAuthorizedSession(sessionId);
        Match match = matchRepository.findById(matchId)
                .filter(m -> m.getSessionId().equals(sessionId))
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy trận đấu."));

        if (match.getStatus() == Enums.MatchStatus.COMPLETED) {
            throw new IllegalStateException("Trận đấu này đã hoàn thành trước đó.");
        }

        Instant now = Instant.now();
        match.setStatus(Enums.MatchStatus.COMPLETED);
        match.setCompletedAt(now);
        if (req != null && req.scoreA() != null && req.scoreB() != null) {
            match.setScoreA(req.scoreA());
            match.setScoreB(req.scoreB());
            match.setScoreStatus(Enums.ScoreStatus.UPDATED);
        } else {
            match.setScoreStatus(Enums.ScoreStatus.PENDING);
        }
        matchRepository.save(match);

        List<Long> pids = List.of(match.getTeamAP1Id(), match.getTeamAP2Id(), match.getTeamBP1Id(), match.getTeamBP2Id());
        List<SessionPlayer> sps = sessionPlayerRepository.findBySessionIdAndPlayerIdIn(sessionId, pids);
        for (SessionPlayer sp : sps) {
            sp.setMatchesPlayed(sp.getMatchesPlayed() + 1);
            sp.setLastPlayedAt(now);
            if (sp.getStatus() == Enums.PlayerSessionStatus.PLAYING) {
                sp.setStatus(Enums.PlayerSessionStatus.READY);
            }
        }
        sessionPlayerRepository.saveAll(sps);

        Court court = requireSingleCourt(sessionId);
        if (session.getStatus() == Enums.SessionStatus.LIVE) {
            boolean promoted = promoteFirstQueuedMatch(sessionId, court.getId());
            if (!promoted) {
                rebuildQueueInternal(session, court, false);
                ensureActiveMatchPlaying(session, court);
            }
            topUpInfiniteQueueIfNeeded(session, court);
        }
        return buildDetailForClubId(session);
    }

    @Transactional
    public SessionDetailResponse undoMatch(Long sessionId, Long matchId) {
        Session session = requireLockedAuthorizedSession(sessionId);
        Match match = matchRepository.findById(matchId)
                .filter(m -> m.getSessionId().equals(sessionId))
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy trận đấu."));

        if (match.getStatus() != Enums.MatchStatus.COMPLETED) {
            throw new IllegalStateException("Chỉ có thể hoàn tác trận đã tick hoàn thành.");
        }

        List<Long> restorePids = List.of(
                match.getTeamAP1Id(), match.getTeamAP2Id(), match.getTeamBP1Id(), match.getTeamBP2Id()
        );

        // Demote any currently PLAYING match on the court back to QUEUED
        List<Match> currentlyPlaying = matchRepository.findByCourtIdAndStatusOrderByRoundOrderAscIdAsc(
                match.getCourtId(), Enums.MatchStatus.PLAYING);
        for (Match playing : currentlyPlaying) {
            playing.setStatus(Enums.MatchStatus.QUEUED);
            playing.setStartedAt(null);
            List<SessionPlayer> pSps = sessionPlayerRepository.findBySessionIdAndPlayerIdIn(
                    sessionId,
                    List.of(playing.getTeamAP1Id(), playing.getTeamAP2Id(), playing.getTeamBP1Id(), playing.getTeamBP2Id())
            );
            for (SessionPlayer sp : pSps) {
                if (sp.getStatus() == Enums.PlayerSessionStatus.PLAYING) {
                    sp.setStatus(Enums.PlayerSessionStatus.READY);
                }
            }
            sessionPlayerRepository.saveAll(pSps);
        }
        matchRepository.saveAll(currentlyPlaying);

        // Restore target match back to PLAYING
        match.setStatus(Enums.MatchStatus.PLAYING);
        match.setCompletedAt(null);
        if (match.getStartedAt() == null) {
            match.setStartedAt(Instant.now());
        }
        matchRepository.save(match);

        List<SessionPlayer> restoredSps = sessionPlayerRepository.findBySessionIdAndPlayerIdIn(sessionId, restorePids);
        for (SessionPlayer sp : restoredSps) {
            sp.setMatchesPlayed(Math.max(0, sp.getMatchesPlayed() - 1));
            if (sp.getStatus() == Enums.PlayerSessionStatus.READY) {
                sp.setStatus(Enums.PlayerSessionStatus.PLAYING);
            }
        }
        sessionPlayerRepository.saveAll(restoredSps);

        if (session.getStatus() == Enums.SessionStatus.ENDED) {
            session.setStatus(Enums.SessionStatus.LIVE);
            sessionRepository.save(session);
        }
        return buildDetailForClubId(session);
    }

    @Transactional
    public SessionDetailResponse endSession(Long sessionId) {
        Session session = requireLockedAuthorizedSession(sessionId);
        // Drop remaining QUEUED matches so final stats reflect what was actually played
        matchRepository.deleteBySessionIdAndStatus(sessionId, Enums.MatchStatus.QUEUED);
        List<SessionPlayer> sps = sessionPlayerRepository.findBySessionId(sessionId);
        for (SessionPlayer sp : sps) {
            if (sp.getStatus() == Enums.PlayerSessionStatus.PLAYING) {
                sp.setStatus(Enums.PlayerSessionStatus.READY);
            }
        }
        sessionPlayerRepository.saveAll(sps);
        session.setStatus(Enums.SessionStatus.ENDED);
        sessionRepository.save(session);
        return buildDetailForClubId(session);
    }

    @Transactional
    public SessionDetailResponse resetSession(Long sessionId) {
        Session session = requireLockedAuthorizedSession(sessionId);
        matchRepository.deleteBySessionId(sessionId);
        List<SessionPlayer> sps = sessionPlayerRepository.findBySessionId(sessionId);
        for (SessionPlayer sp : sps) {
            sp.setMatchesPlayed(0);
            sp.setFairnessOffset(0);
            sp.setLastPlayedAt(null);
            if (sp.getStatus() == Enums.PlayerSessionStatus.PLAYING
                    || sp.getStatus() == Enums.PlayerSessionStatus.RESTING) {
                sp.setStatus(Enums.PlayerSessionStatus.READY);
            }
        }
        sessionPlayerRepository.saveAll(sps);
        session.setStatus(Enums.SessionStatus.DRAFT);
        sessionRepository.save(session);
        return buildDetailForClubId(session);
    }

    @Transactional
    public SessionDetailResponse updateScore(Long sessionId, Long matchId, UpdateScoreRequest req) {
        Session session = requireLockedAuthorizedSession(sessionId);
        Match match = matchRepository.findById(matchId)
                .filter(m -> m.getSessionId().equals(sessionId))
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy trận đấu."));
        match.setScoreA(req.scoreA());
        match.setScoreB(req.scoreB());
        match.setScoreStatus(Enums.ScoreStatus.UPDATED);
        matchRepository.save(match);
        return buildDetailForClubId(session);
    }

    public SessionDetailResponse getSessionDetail(Long sessionId) {
        Session session = requireAuthorizedSession(sessionId);
        return buildDetailForClubId(session);
    }

    public SessionDetailResponse getPublicSessionDetail(String publicCode) {
        Session session = sessionRepository.findByPublicCode(publicCode)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy buổi chơi."));
        return buildDetailForClubId(session);
    }

    @Transactional
    public void deleteSessions(Long clubId, List<Long> sessionIds) {
        authService.requireAdmin(clubId);
        if (sessionIds == null || sessionIds.isEmpty()) {
            return;
        }
        Set<Long> targetIds = new HashSet<>(sessionIds);
        List<Session> toDelete = sessionRepository.findByClubIdOrderByCreatedAtDescIdDesc(clubId).stream()
                .filter(s -> targetIds.contains(s.getId()))
                .toList();
        if (toDelete.isEmpty()) {
            return;
        }
        for (Session s : toDelete) {
            matchRepository.deleteBySessionId(s.getId());
            sessionRepository.delete(s);
        }
        sessionRepository.flush();
    }

    @Transactional
    public void deleteAllClubSessions(Long clubId) {
        authService.requireHost(clubId);
        List<Session> all = sessionRepository.findByClubIdOrderByCreatedAtDescIdDesc(clubId);
        if (all.isEmpty()) {
            return;
        }
        for (Session s : all) {
            matchRepository.deleteBySessionId(s.getId());
            sessionRepository.delete(s);
        }
        sessionRepository.flush();
    }

    // -------------------------------------------------------------------------
    // Golden Cycle + Infinite Loop Queue Orchestration
    // -------------------------------------------------------------------------

    private void rebuildQueueInternal(Session session, Court court, boolean failIfUnderFour) {
        Long sessionId = session.getId();
        List<SessionPlayer> activeParticipants = findActiveParticipants(sessionId);

        matchRepository.deleteBySessionIdAndStatus(sessionId, Enums.MatchStatus.QUEUED);
        matchRepository.flush();

        if (activeParticipants.size() < MIN_PLAYERS) {
            if (failIfUnderFour) {
                throw new IllegalStateException("Cần ít nhất 4 người chơi đã có mặt tại sân để ghép cặp.");
            }
            return;
        }

        List<Match> existingMatches = matchRepository.findBySessionIdOrderByRoundOrderAscIdAsc(sessionId);
        Set<Long> currentlyPlayingIds = new HashSet<>();
        Map<String, Integer> partnerCounts = new HashMap<>();
        int maxRound = 0;
        int completedOrPlayingCount = 0;

        for (Match m : existingMatches) {
            maxRound = Math.max(maxRound, m.getRoundOrder());
            partnerCounts.merge(PairingEngine.pairKey(m.getTeamAP1Id(), m.getTeamAP2Id()), 1, Integer::sum);
            partnerCounts.merge(PairingEngine.pairKey(m.getTeamBP1Id(), m.getTeamBP2Id()), 1, Integer::sum);
            if (m.getStatus() == Enums.MatchStatus.COMPLETED || m.getStatus() == Enums.MatchStatus.PLAYING) {
                completedOrPlayingCount++;
            }
            if (m.getStatus() == Enums.MatchStatus.PLAYING) {
                Collections.addAll(currentlyPlayingIds,
                        m.getTeamAP1Id(), m.getTeamAP2Id(), m.getTeamBP1Id(), m.getTeamBP2Id());
            }
        }

        Map<Long, Player> playersById = loadPlayersMap(activeParticipants);
        Long weakestId = findWeakestActivePlayerId(activeParticipants, playersById);
        Long lastCarrier = findLastCarrierOf(existingMatches, weakestId);

        int cycleLen = pairingEngine.canonicalCycleLength(activeParticipants.size());
        int cycleIndex = completedOrPlayingCount / Math.max(1, cycleLen);

        List<PairingEngine.PlayerCandidate> candidates = activeParticipants.stream()
                .map(sp -> {
                    Player p = playersById.get(sp.getPlayerId());
                    double rating = p != null ? p.getRecRating().doubleValue() : 3.0;
                    int inProgress = currentlyPlayingIds.contains(sp.getPlayerId()) ? 1 : 0;
                    int eff = sp.getMatchesPlayed() + sp.getFairnessOffset() + inProgress;
                    long lastMs = sp.getLastPlayedAt() != null ? sp.getLastPlayedAt().toEpochMilli() : 0L;
                    return new PairingEngine.PlayerCandidate(sp.getPlayerId(), rating, eff, lastMs);
                })
                .toList();

        List<PairingEngine.GeneratedMatch> generated = pairingEngine.generateCycleQueue(
                candidates,
                court.getId(),
                maxRound + 1,
                cycleIndex,
                sessionId,
                currentlyPlayingIds,
                partnerCounts,
                lastCarrier
        );

        saveGeneratedAsQueued(sessionId, generated);
    }

    /**
     * Infinite Loop guarantee: whenever remaining QUEUED matches drop below half a cycle (min 2),
     * seamlessly appends the next Golden Cycle at the end of the queue without altering already-queued
     * matches, so the court never runs out of matches even during overtime.
     */
    private void topUpInfiniteQueueIfNeeded(Session session, Court court) {
        if (session.getStatus() == Enums.SessionStatus.ENDED) return;
        Long sessionId = session.getId();
        List<SessionPlayer> activeParticipants = findActiveParticipants(sessionId);
        if (activeParticipants.size() < MIN_PLAYERS) return;

        int cycleLen = pairingEngine.canonicalCycleLength(activeParticipants.size());
        int minLookahead = Math.max(2, (cycleLen + 1) / 2);

        List<Match> allMatches = matchRepository.findBySessionIdOrderByRoundOrderAscIdAsc(sessionId);
        List<Match> queued = allMatches.stream()
                .filter(m -> m.getStatus() == Enums.MatchStatus.QUEUED)
                .toList();
        if (queued.size() >= minLookahead) {
            return;
        }

        // Simulate state at the tail of the current queue so the appended cycle connects seamlessly!
        Map<Long, Integer> simulatedEff = new HashMap<>();
        Map<Long, Long> simulatedLastMs = new HashMap<>();
        for (SessionPlayer sp : activeParticipants) {
            simulatedEff.put(sp.getPlayerId(), sp.getMatchesPlayed() + sp.getFairnessOffset());
            simulatedLastMs.put(sp.getPlayerId(), sp.getLastPlayedAt() != null ? sp.getLastPlayedAt().toEpochMilli() : 0L);
        }

        Map<String, Integer> partnerCounts = new HashMap<>();
        Set<Long> tailPlayingIds = new HashSet<>();
        int maxRound = 0;
        long seqTime = Instant.now().toEpochMilli();

        for (Match m : allMatches) {
            maxRound = Math.max(maxRound, m.getRoundOrder());
            partnerCounts.merge(PairingEngine.pairKey(m.getTeamAP1Id(), m.getTeamAP2Id()), 1, Integer::sum);
            partnerCounts.merge(PairingEngine.pairKey(m.getTeamBP1Id(), m.getTeamBP2Id()), 1, Integer::sum);
            if (m.getStatus() == Enums.MatchStatus.PLAYING || m.getStatus() == Enums.MatchStatus.QUEUED) {
                seqTime += 1000L;
                for (Long pid : List.of(m.getTeamAP1Id(), m.getTeamAP2Id(), m.getTeamBP1Id(), m.getTeamBP2Id())) {
                    if (simulatedEff.containsKey(pid)) {
                        simulatedEff.merge(pid, 1, Integer::sum);
                        simulatedLastMs.put(pid, seqTime);
                    }
                }
                tailPlayingIds = new HashSet<>(List.of(
                        m.getTeamAP1Id(), m.getTeamAP2Id(), m.getTeamBP1Id(), m.getTeamBP2Id()
                ));
            }
        }

        Map<Long, Player> playersById = loadPlayersMap(activeParticipants);
        Long weakestId = findWeakestActivePlayerId(activeParticipants, playersById);
        Long lastCarrier = findLastCarrierOf(allMatches, weakestId);
        int nextCycleIndex = Math.max(1, allMatches.size() / Math.max(1, cycleLen));

        List<PairingEngine.PlayerCandidate> candidates = activeParticipants.stream()
                .map(sp -> {
                    Player p = playersById.get(sp.getPlayerId());
                    double rating = p != null ? p.getRecRating().doubleValue() : 3.0;
                    return new PairingEngine.PlayerCandidate(
                            sp.getPlayerId(),
                            rating,
                            simulatedEff.getOrDefault(sp.getPlayerId(), 0),
                            simulatedLastMs.getOrDefault(sp.getPlayerId(), 0L)
                    );
                })
                .toList();

        List<PairingEngine.GeneratedMatch> appended = pairingEngine.generateCycleQueue(
                candidates,
                court.getId(),
                maxRound + 1,
                nextCycleIndex,
                sessionId,
                tailPlayingIds,
                partnerCounts,
                lastCarrier
        );
        saveGeneratedAsQueued(sessionId, appended);
    }

    private void ensureActiveMatchPlaying(Session session, Court court) {
        List<Match> playing = matchRepository.findByCourtIdAndStatusOrderByRoundOrderAscIdAsc(
                court.getId(), Enums.MatchStatus.PLAYING);
        if (!playing.isEmpty()) return;
        promoteFirstQueuedMatch(session.getId(), court.getId());
    }

    private boolean promoteFirstQueuedMatch(Long sessionId, Long courtId) {
        List<Match> queued = matchRepository.findByCourtIdAndStatusOrderByRoundOrderAscIdAsc(
                courtId, Enums.MatchStatus.QUEUED);
        if (queued.isEmpty()) return false;

        List<SessionPlayer> allSps = sessionPlayerRepository.findBySessionId(sessionId);
        Map<Long, SessionPlayer> spById = allSps.stream()
                .collect(Collectors.toMap(SessionPlayer::getPlayerId, Function.identity()));

        Match next = queued.get(0);
        List<Long> pids = List.of(
                next.getTeamAP1Id(), next.getTeamAP2Id(),
                next.getTeamBP1Id(), next.getTeamBP2Id()
        );
        for (Long pid : pids) {
            SessionPlayer sp = spById.get(pid);
            if (sp == null
                    || sp.getStatus() == Enums.PlayerSessionStatus.ABSENT
                    || sp.getStatus() == Enums.PlayerSessionStatus.LEFT) {
                return false;
            }
        }

        next.setStatus(Enums.MatchStatus.PLAYING);
        next.setStartedAt(Instant.now());
        matchRepository.save(next);

        List<SessionPlayer> sps = sessionPlayerRepository.findBySessionIdAndPlayerIdIn(sessionId, pids);
        for (SessionPlayer sp : sps) {
            if (sp.getStatus() == Enums.PlayerSessionStatus.READY
                    || sp.getStatus() == Enums.PlayerSessionStatus.RESTING) {
                sp.setStatus(Enums.PlayerSessionStatus.PLAYING);
            }
        }
        sessionPlayerRepository.saveAll(sps);
        return true;
    }

    private void saveGeneratedAsQueued(Long sessionId, List<PairingEngine.GeneratedMatch> generated) {
        if (generated.isEmpty()) return;
        List<Match> toInsert = new ArrayList<>(generated.size());
        for (PairingEngine.GeneratedMatch gm : generated) {
            Match m = new Match();
            m.setSessionId(sessionId);
            m.setCourtId(gm.courtId());
            m.setRoundOrder(gm.roundOrder());
            m.setTeamAP1Id(gm.teamAP1Id());
            m.setTeamAP2Id(gm.teamAP2Id());
            m.setTeamBP1Id(gm.teamBP1Id());
            m.setTeamBP2Id(gm.teamBP2Id());
            m.setScoreStatus(Enums.ScoreStatus.PENDING);
            m.setStatus(Enums.MatchStatus.QUEUED);
            toInsert.add(m);
        }
        matchRepository.saveAll(toInsert);
    }

    private List<SessionPlayer> findActiveParticipants(Long sessionId) {
        return sessionPlayerRepository.findBySessionId(sessionId).stream()
                .filter(sp -> sp.getStatus() == Enums.PlayerSessionStatus.READY
                        || sp.getStatus() == Enums.PlayerSessionStatus.PLAYING)
                .toList();
    }

    private Map<Long, Player> loadPlayersMap(List<SessionPlayer> sps) {
        List<Long> ids = sps.stream().map(SessionPlayer::getPlayerId).toList();
        if (ids.isEmpty()) return Map.of();
        return playerRepository.findAllById(ids).stream()
                .collect(Collectors.toMap(Player::getId, Function.identity()));
    }

    private Long findWeakestActivePlayerId(List<SessionPlayer> active, Map<Long, Player> playersById) {
        return active.stream()
                .min(Comparator.comparingDouble(sp -> {
                    Player p = playersById.get(sp.getPlayerId());
                    return p != null ? p.getRecRating().doubleValue() : 3.0;
                }))
                .map(SessionPlayer::getPlayerId)
                .orElse(null);
    }

    private Long findLastCarrierOf(List<Match> orderedMatches, Long weakestId) {
        if (weakestId == null || orderedMatches.isEmpty()) return null;
        for (int i = orderedMatches.size() - 1; i >= 0; i--) {
            Match m = orderedMatches.get(i);
            if (m.getTeamAP1Id().equals(weakestId)) return m.getTeamAP2Id();
            if (m.getTeamAP2Id().equals(weakestId)) return m.getTeamAP1Id();
            if (m.getTeamBP1Id().equals(weakestId)) return m.getTeamBP2Id();
            if (m.getTeamBP2Id().equals(weakestId)) return m.getTeamBP1Id();
        }
        return null;
    }

    private Set<Long> resolvePlayingPlayerIds(Long sessionId) {
        Set<Long> ids = new HashSet<>();
        for (Match m : matchRepository.findBySessionIdAndStatus(sessionId, Enums.MatchStatus.PLAYING)) {
            Collections.addAll(ids, m.getTeamAP1Id(), m.getTeamAP2Id(), m.getTeamBP1Id(), m.getTeamBP2Id());
        }
        return ids;
    }

    /**
     * Computes {@code maxEff} among already-present active players (including any active PLAYING match):
     * - If everyone is tied at {@code k}, newcomer receives {@code fairnessOffset = k} and enters immediately.
     * - If players differ by {@code +-1} ({@code k} vs {@code k+1}), newcomer receives {@code k+1}
     *   and waits at most 1 match while the {@code k}-group catches up before joining the new cycle.
     */
    private int computeLatecomerMaxEff(List<SessionPlayer> existingSps, Set<Long> currentlyPlayingIds) {
        return existingSps.stream()
                .filter(sp -> sp.getStatus() == Enums.PlayerSessionStatus.READY
                        || sp.getStatus() == Enums.PlayerSessionStatus.PLAYING)
                .mapToInt(sp -> sp.getMatchesPlayed()
                        + sp.getFairnessOffset()
                        + (currentlyPlayingIds.contains(sp.getPlayerId()) ? 1 : 0))
                .max()
                .orElse(0);
    }

    private Court requireSingleCourt(Long sessionId) {
        List<Court> courts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(sessionId);
        if (courts.isEmpty()) {
            Court fallback = new Court();
            fallback.setSessionId(sessionId);
            fallback.setName("Sân 1");
            fallback.setDisplayOrder(1);
            return courtRepository.save(fallback);
        }
        return courts.get(0);
    }

    private Instant nowVietnamInstant() {
        return ZonedDateTime.now(VIETNAM_ZONE).toInstant();
    }

    /**
     * Compares a player's check-in timestamp against the session's scheduled start time in
     * Vietnam timezone (Asia/Ho_Chi_Minh): strictly more than 15 minutes late is flagged {@code late}.
     */
    private boolean isLateArrival(Session session, Instant checkedInAt) {
        if (checkedInAt == null) return false;
        Instant ref = session.getScheduledStartAt() != null
                ? session.getScheduledStartAt()
                : session.getCreatedAt();
        if (ref == null) return false;
        ZonedDateTime scheduledVn = ref.atZone(VIETNAM_ZONE);
        ZonedDateTime checkedInVn = checkedInAt.atZone(VIETNAM_ZONE);
        return Duration.between(scheduledVn, checkedInVn).getSeconds() > LATE_THRESHOLD_SECONDS;
    }

    private void pruneOldClubSessions(Long clubId) {
        List<Session> all = sessionRepository.findByClubIdOrderByCreatedAtDescIdDesc(clubId);
        if (all.size() <= MAX_RECENT_SESSIONS_PER_CLUB) {
            return;
        }
        List<Session> toDelete = all.subList(MAX_RECENT_SESSIONS_PER_CLUB, all.size());
        for (Session old : toDelete) {
            matchRepository.deleteBySessionId(old.getId());
            sessionRepository.delete(old);
        }
        sessionRepository.flush();
    }

    private Session requireAuthorizedSession(Long sessionId) {
        Session session = sessionRepository.findById(sessionId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy buổi chơi."));
        authService.requireAdmin(session.getClubId());
        return session;
    }

    private Session requireLockedAuthorizedSession(Long sessionId) {
        Session session = sessionRepository.findByIdForUpdate(sessionId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy buổi chơi."));
        authService.requireAdmin(session.getClubId());
        return session;
    }

    private SessionDetailResponse buildDetailForClubId(Session session) {
        Club club = clubRepository.findById(session.getClubId())
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy CLB."));
        return buildDetail(session, club);
    }

    private SessionDetailResponse buildDetail(Session session, Club club) {
        List<Court> courts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(session.getId());
        Map<Long, String> courtNames = courts.stream().collect(Collectors.toMap(Court::getId, Court::getName));
        List<SessionPlayer> sps = sessionPlayerRepository.findBySessionId(session.getId());
        List<Match> matches = matchRepository.findBySessionIdOrderByRoundOrderAscIdAsc(session.getId());

        Set<Long> allPlayerIds = new HashSet<>();
        sps.forEach(sp -> allPlayerIds.add(sp.getPlayerId()));
        matches.forEach(m -> {
            allPlayerIds.add(m.getTeamAP1Id());
            allPlayerIds.add(m.getTeamAP2Id());
            allPlayerIds.add(m.getTeamBP1Id());
            allPlayerIds.add(m.getTeamBP2Id());
        });

        Map<Long, Player> players = allPlayerIds.isEmpty()
                ? Map.of()
                : playerRepository.findAllById(allPlayerIds).stream()
                        .collect(Collectors.toMap(Player::getId, Function.identity()));

        List<CourtView> courtViews = courts.stream()
                .map(c -> new CourtView(c.getId(), c.getName(), c.getDisplayOrder()))
                .toList();

        List<ParticipantView> participantViews = sps.stream()
                .map(sp -> {
                    Player p = players.get(sp.getPlayerId());
                    boolean late = isLateArrival(session, sp.getCheckedInAt());
                    boolean leftEarly = sp.getStatus() == Enums.PlayerSessionStatus.LEFT;
                    return new ParticipantView(
                            sp.getPlayerId(),
                            p != null ? p.getName() : "N/A",
                            p != null ? p.getGender() : Enums.Gender.UNSPECIFIED,
                            p != null ? p.getRecRating() : null,
                            p != null ? p.getDuprRating() : null,
                            sp.getStatus(),
                            sp.getMatchesPlayed(),
                            sp.getFairnessOffset(),
                            sp.getLastPlayedAt(),
                            sp.getCheckedInAt(),
                            sp.getCheckedOutAt(),
                            late,
                            leftEarly
                    );
                })
                .sorted(Comparator.comparingInt(ParticipantView::matchesPlayed).thenComparing(ParticipantView::name))
                .toList();

        List<MatchView> matchViews = matches.stream()
                .map(m -> new MatchView(
                        m.getId(),
                        m.getCourtId(),
                        courtNames.getOrDefault(m.getCourtId(), "Sân 1"),
                        m.getRoundOrder(),
                        toSlot(players.get(m.getTeamAP1Id())),
                        toSlot(players.get(m.getTeamAP2Id())),
                        toSlot(players.get(m.getTeamBP1Id())),
                        toSlot(players.get(m.getTeamBP2Id())),
                        m.getScoreA(),
                        m.getScoreB(),
                        m.getScoreStatus(),
                        m.getStatus(),
                        m.getStartedAt(),
                        m.getCompletedAt()
                ))
                .toList();

        SessionStatsView stats = computeStats(participantViews, matches);
        return new SessionDetailResponse(toSummary(session), club.getName(), courtViews, participantViews, matchViews, stats);
    }

    private SessionStatsView computeStats(List<ParticipantView> participants, List<Match> matches) {
        int totalMatches = matches.size();
        int completedMatches = (int) matches.stream().filter(m -> m.getStatus() == Enums.MatchStatus.COMPLETED).count();
        int scoredMatches = (int) matches.stream()
                .filter(m -> m.getStatus() == Enums.MatchStatus.COMPLETED && m.getScoreStatus() == Enums.ScoreStatus.UPDATED)
                .count();
        int pendingScoreMatches = completedMatches - scoredMatches;

        Map<Long, int[]> acc = new HashMap<>(); // [scored, wins, losses, pointDiff]
        for (Match m : matches) {
            if (m.getStatus() != Enums.MatchStatus.COMPLETED || m.getScoreStatus() != Enums.ScoreStatus.UPDATED) continue;
            if (m.getScoreA() == null || m.getScoreB() == null) continue;
            int diffA = m.getScoreA() - m.getScoreB();
            int winA = diffA > 0 ? 1 : 0;
            int winB = diffA < 0 ? 1 : 0;
            for (Long pid : List.of(m.getTeamAP1Id(), m.getTeamAP2Id())) {
                int[] s = acc.computeIfAbsent(pid, k -> new int[4]);
                s[0]++; s[1] += winA; s[2] += winB; s[3] += diffA;
            }
            for (Long pid : List.of(m.getTeamBP1Id(), m.getTeamBP2Id())) {
                int[] s = acc.computeIfAbsent(pid, k -> new int[4]);
                s[0]++; s[1] += winB; s[2] += winA; s[3] -= diffA;
            }
        }

        int bestMvpScore = Integer.MIN_VALUE;
        if (scoredMatches > 0) {
            for (int[] s : acc.values()) {
                if (s[0] > 0) {
                    bestMvpScore = Math.max(bestMvpScore, s[1] * 100 + s[3]);
                }
            }
        }

        final int topMvpScore = bestMvpScore;
        List<PlayerStatView> leaderboard = participants.stream()
                .map(p -> {
                    int[] s = acc.getOrDefault(p.playerId(), new int[4]);
                    int scored = s[0], wins = s[1], losses = s[2], diff = s[3];
                    double winRate = scored > 0 ? Math.round((wins * 1000.0) / scored) / 10.0 : 0.0;
                    boolean isMvp = scored > 0 && (wins * 100 + diff) == topMvpScore;
                    return new PlayerStatView(
                            p.playerId(), p.name(), p.recRating(),
                            p.matchesPlayed(), scored, wins, losses, winRate, diff,
                            isMvp, p.late(), p.leftEarly()
                    );
                })
                .sorted(Comparator
                        .comparingInt(PlayerStatView::wins).reversed()
                        .thenComparingInt(PlayerStatView::pointDiff).reversed()
                        .thenComparingInt(PlayerStatView::matchesPlayed).reversed())
                .toList();

        return new SessionStatsView(totalMatches, completedMatches, scoredMatches, pendingScoreMatches, leaderboard);
    }

    private PlayerSlot toSlot(Player p) {
        if (p == null) return new PlayerSlot(0L, "N/A", null, null);
        return new PlayerSlot(p.getId(), p.getName(), p.getRecRating(), p.getDuprRating());
    }

    private SessionSummaryResponse toSummary(Session s) {
        Instant scheduled = s.getScheduledStartAt() != null ? s.getScheduledStartAt() : s.getCreatedAt();
        return new SessionSummaryResponse(
                s.getId(), s.getClubId(), s.getTitle(),
                s.getDurationMinutes(), s.getTargetScore(),
                s.getPublicCode(), s.getStatus(), scheduled, s.getCreatedAt()
        );
    }

    private String generatePublicCode() {
        String chars = "abcdefghjkmnpqrstuvwxyz23456789";
        StringBuilder sb = new StringBuilder(12);
        for (int i = 0; i < 12; i++) {
            sb.append(chars.charAt(RANDOM.nextInt(chars.length())));
        }
        return sb.toString();
    }
}
