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
 * Core orchestration service for club play sessions.
 * Manages session creation (with optional deferred check-in), court attendance tracking,
 * latecomer no-catch-up fairness offsets, >20-minute late badges, active-court early-leave
 * protection, match generation/promotion/completion/undo/swap/cancellation, and session retention.
 */
@Service
public class SessionService {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final int MAX_RECENT_SESSIONS_PER_CLUB = 10;
    private static final int HARD_CAP_PLAYERS_PER_COURT = 10;
    private static final long LATE_THRESHOLD_SECONDS = 20L * 60L;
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

        int courtCount = req.courtNames().size();
        int maxAllowedPlayers = courtCount * HARD_CAP_PLAYERS_PER_COURT;
        int requestedPlayers = req.playerIds() != null ? new HashSet<>(req.playerIds()).size() : 0;
        if (requestedPlayers > maxAllowedPlayers) {
            throw new IllegalArgumentException(
                    courtCount + " sân chỉ cho phép tối đa " + maxAllowedPlayers + " người chơi (10 người/sân)."
            );
        }

        Instant now = Instant.now();
        boolean deferCheckIn = Boolean.TRUE.equals(req.deferCheckIn());
        int targetScore = req.targetScore() != null ? req.targetScore() : 11;
        int minutesPerMatch = req.minutesPerMatch() != null
                ? req.minutesPerMatch()
                : (targetScore >= 15
                        ? PairingEngine.DEFAULT_MINUTES_PER_MATCH_15
                        : PairingEngine.DEFAULT_MINUTES_PER_MATCH_11);

        Session session = new Session();
        session.setClubId(clubId);
        session.setTitle(req.title().trim());
        session.setMode(req.mode());
        session.setCourtRotationMode(req.courtRotationMode());
        session.setDurationMinutes(req.durationMinutes());
        session.setTargetScore(targetScore);
        session.setMinutesPerMatch(minutesPerMatch);
        session.setMaxPlayersPerCourt(req.maxPlayersPerCourt() != null
                ? Math.min(req.maxPlayersPerCourt(), HARD_CAP_PLAYERS_PER_COURT)
                : 8);
        session.setBalancedRatio(req.balancedRatio() != null ? req.balancedRatio() : 70);
        session.setPublicCode(generatePublicCode());
        session.setStatus(Enums.SessionStatus.DRAFT);
        session.setScheduledStartAt(req.scheduledStartAt() != null ? req.scheduledStartAt() : now);
        session = sessionRepository.save(session);

        List<Court> courtsToSave = new ArrayList<>(courtCount);
        int activeCount = 0;
        for (int i = 0; i < courtCount; i++) {
            boolean initialActive = req.courtInitialActive() == null
                    || i >= req.courtInitialActive().size()
                    || req.courtInitialActive().get(i) == null
                    || req.courtInitialActive().get(i);
            if (initialActive) activeCount++;
            String openTime = (req.courtOpenTimes() != null && i < req.courtOpenTimes().size())
                    ? normalizeTimeHHMM(req.courtOpenTimes().get(i))
                    : null;
            String closeTime = (req.courtCloseTimes() != null && i < req.courtCloseTimes().size())
                    ? normalizeTimeHHMM(req.courtCloseTimes().get(i))
                    : null;
            Court court = new Court();
            court.setSessionId(session.getId());
            court.setName(req.courtNames().get(i).trim());
            court.setDisplayOrder(i + 1);
            court.setActive(initialActive);
            court.setClosingAfterMatch(false);
            court.setScheduledOpenTime(openTime);
            court.setScheduledCloseTime(closeTime);
            courtsToSave.add(court);
        }
        if (activeCount == 0 && !courtsToSave.isEmpty()) {
            courtsToSave.get(0).setActive(true);
        }
        List<Court> courts = courtRepository.saveAll(courtsToSave);

        if (req.playerIds() != null && !req.playerIds().isEmpty()) {
            List<Player> validPlayers = playerRepository.findByIdInAndClubId(req.playerIds(), clubId);
            Map<Long, Integer> courtIdxMap = req.playerCourtIndex() != null ? req.playerCourtIndex() : Map.of();
            Map<Integer, Integer> perCourtCounts = new HashMap<>();
            List<SessionPlayer> spsToSave = new ArrayList<>(validPlayers.size());
            for (Player p : validPlayers) {
                SessionPlayer sp = new SessionPlayer();
                sp.setSessionId(session.getId());
                sp.setPlayerId(p.getId());
                sp.setStatus(deferCheckIn ? Enums.PlayerSessionStatus.ABSENT : Enums.PlayerSessionStatus.READY);
                sp.setCheckedInAt(deferCheckIn ? null : now);
                Integer idx = courtIdxMap.get(p.getId());
                if (idx != null && idx >= 0 && idx < courts.size()) {
                    if (req.courtRotationMode() == Enums.CourtRotationMode.PER_COURT) {
                        int c = perCourtCounts.merge(idx, 1, Integer::sum);
                        if (c > HARD_CAP_PLAYERS_PER_COURT) {
                            throw new IllegalArgumentException(
                                    courts.get(idx).getName() + " vượt quá giới hạn 10 người/sân."
                            );
                        }
                    }
                    sp.setAssignedCourtId(courts.get(idx).getId());
                } else if (req.courtRotationMode() == Enums.CourtRotationMode.PER_COURT && !courts.isEmpty()) {
                    sp.setAssignedCourtId(courts.get(0).getId());
                }
                spsToSave.add(sp);
            }
            sessionPlayerRepository.saveAll(spsToSave);
        }

        pruneOldClubSessions(clubId);
        return buildDetail(session, club);
    }

    @Transactional
    public SessionDetailResponse addParticipant(Long sessionId, AddParticipantRequest req) {
        Session session = requireLockedAuthorizedSession(sessionId);
        if (session.getStatus() == Enums.SessionStatus.ENDED) {
            throw new IllegalStateException("Buổi giao lưu đã kết thúc.");
        }

        List<Court> courts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(sessionId);
        List<SessionPlayer> existingSps = sessionPlayerRepository.findBySessionId(sessionId);
        int maxAllowed = Math.max(1, courts.size()) * HARD_CAP_PLAYERS_PER_COURT;
        if (existingSps.size() >= maxAllowed) {
            throw new IllegalStateException(
                    "Đã đạt giới hạn tối đa " + maxAllowed + " người cho " + courts.size() + " sân (10 người/sân)."
            );
        }

        validateCourtOwnership(req.assignedCourtId(), courts);

        Player player;
        if (req.existingPlayerId() != null) {
            player = playerRepository.findById(req.existingPlayerId())
                    .filter(p -> p.getClubId().equals(session.getClubId()))
                    .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy thành viên trong CLB."));
        } else {
            if (req.guestName() == null || req.guestName().isBlank() || req.recRating() == null) {
                throw new IllegalArgumentException("Khách xé vé cần nhập tên và trình độ.");
            }
            player = new Player();
            player.setClubId(session.getClubId());
            player.setName(req.guestName().trim());
            player.setGender(req.gender() != null ? req.gender() : Enums.Gender.UNSPECIFIED);
            player.setRecRating(req.recRating());
            player.setDuprRating(req.duprRating());
            player.setGuest(true);
            player = playerRepository.save(player);
        }

        if (sessionPlayerRepository.findBySessionIdAndPlayerId(sessionId, player.getId()).isPresent()) {
            throw new IllegalStateException("Người chơi này đã có mặt trong buổi chơi.");
        }

        Map<Long, String> playingCourtByPlayer = resolvePlayingCourtByPlayer(sessionId, courts);
        int baseline = session.getStatus() == Enums.SessionStatus.LIVE
                ? computeNoCatchUpBaseline(existingSps, playingCourtByPlayer.keySet())
                : 0;

        SessionPlayer sp = new SessionPlayer();
        sp.setSessionId(sessionId);
        sp.setPlayerId(player.getId());
        sp.setAssignedCourtId(req.assignedCourtId() != null
                ? req.assignedCourtId()
                : (session.getCourtRotationMode() == Enums.CourtRotationMode.PER_COURT && !courts.isEmpty()
                        ? courts.get(0).getId()
                        : null));
        sp.setStatus(Enums.PlayerSessionStatus.READY);
        sp.setCheckedInAt(nowVietnamInstant());
        sp.setFairnessOffset(baseline);
        sp.setTicketPaid(Boolean.TRUE.equals(req.ticketPaid()));
        sessionPlayerRepository.save(sp);

        return buildDetailForClubId(session);
    }

    @Transactional
    public SessionDetailResponse updateParticipant(Long sessionId, Long playerId, UpdateParticipantRequest req) {
        Session session = requireLockedAuthorizedSession(sessionId);
        List<Court> courts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(sessionId);
        if (req.assignedCourtId() != null) {
            validateCourtOwnership(req.assignedCourtId(), courts);
        }
        SessionPlayer sp = sessionPlayerRepository.findBySessionIdAndPlayerId(sessionId, playerId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy người chơi trong buổi này."));

        if (req.status() != null) {
            Map<Long, String> playingCourts = resolvePlayingCourtByPlayer(sessionId, courts);
            String activeCourt = playingCourts.get(playerId);
            if (activeCourt != null
                    && (req.status() == Enums.PlayerSessionStatus.LEFT
                        || req.status() == Enums.PlayerSessionStatus.ABSENT)) {
                String pName = playerRepository.findById(playerId).map(Player::getName).orElse("Người chơi");
                throw new IllegalStateException(
                        pName + " đang đánh ở " + activeCourt
                                + " — vui lòng đổi người, tick xong trận hoặc hủy cặp đấu trước."
                );
            }
            Instant now = nowVietnamInstant();
            if (req.status() == Enums.PlayerSessionStatus.READY && sp.getStatus() == Enums.PlayerSessionStatus.ABSENT) {
                List<SessionPlayer> allSps = sessionPlayerRepository.findBySessionId(sessionId);
                int baseline = session.getStatus() == Enums.SessionStatus.LIVE
                        ? computeNoCatchUpBaseline(allSps, playingCourts.keySet())
                        : 0;
                sp.setCheckedInAt(now);
                sp.setCheckedOutAt(null);
                sp.setFairnessOffset(Math.max(0, baseline - sp.getMatchesPlayed()));
            } else if (req.status() == Enums.PlayerSessionStatus.LEFT) {
                if (sp.getCheckedInAt() == null) sp.setCheckedInAt(now);
                sp.setCheckedOutAt(now);
            } else if (req.status() == Enums.PlayerSessionStatus.ABSENT) {
                sp.setCheckedInAt(null);
                sp.setCheckedOutAt(null);
                sp.setFairnessOffset(0);
            }
            sp.setStatus(activeCourt != null && req.status() == Enums.PlayerSessionStatus.READY
                    ? Enums.PlayerSessionStatus.PLAYING
                    : req.status());
        }
        if (req.ticketPaid() != null) sp.setTicketPaid(req.ticketPaid());
        if (req.assignedCourtId() != null) sp.setAssignedCourtId(req.assignedCourtId());
        sessionPlayerRepository.save(sp);
        return buildDetailForClubId(session);
    }

    /**
     * Batch-updates player attendance states (ABSENT / READY / LEFT), enforces active-court
     * protection so players currently PLAYING cannot be marked LEFT/ABSENT, assigns a no-catch-up
     * {@code fairnessOffset} to latecomers joining a LIVE session, and optionally rebuilds queued matches.
     */
    @Transactional
    public SessionDetailResponse updateAttendance(Long sessionId, UpdateAttendanceRequest req) {
        Session session = requireLockedAuthorizedSession(sessionId);
        if (session.getStatus() == Enums.SessionStatus.ENDED) {
            throw new IllegalStateException("Buổi giao lưu đã kết thúc.");
        }

        List<Court> courts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(sessionId);
        List<SessionPlayer> allSps = sessionPlayerRepository.findBySessionId(sessionId);
        Map<Long, SessionPlayer> spByPlayerId = allSps.stream()
                .collect(Collectors.toMap(SessionPlayer::getPlayerId, Function.identity()));
        Map<Long, Player> playersById = playerRepository.findAllById(spByPlayerId.keySet()).stream()
                .collect(Collectors.toMap(Player::getId, Function.identity()));

        Map<Long, String> playingCourts = resolvePlayingCourtByPlayer(sessionId, courts);
        boolean isLiveOrStarted = session.getStatus() == Enums.SessionStatus.LIVE
                || !matchRepository.findBySessionIdOrderByRoundOrderAscIdAsc(sessionId).isEmpty();
        int baseline = isLiveOrStarted ? computeNoCatchUpBaseline(allSps, playingCourts.keySet()) : 0;

        Instant now = nowVietnamInstant();
        List<SessionPlayer> modified = new ArrayList<>();

        for (AttendanceItem item : req.updates()) {
            SessionPlayer sp = spByPlayerId.get(item.playerId());
            if (sp == null) {
                throw new IllegalArgumentException("Không tìm thấy người chơi trong buổi này.");
            }
            Player p = playersById.get(item.playerId());
            String pName = p != null ? p.getName() : "Người chơi";
            String activeCourt = playingCourts.get(sp.getPlayerId());

            Enums.PlayerSessionStatus targetStatus = item.status();
            if (activeCourt != null
                    && (targetStatus == Enums.PlayerSessionStatus.LEFT
                        || targetStatus == Enums.PlayerSessionStatus.ABSENT)) {
                throw new IllegalStateException(
                        pName + " đang đánh ở " + activeCourt
                                + " — vui lòng đổi người, tick xong trận hoặc hủy cặp đấu trước."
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
                        sp.setFairnessOffset(Math.max(0, baseline - sp.getMatchesPlayed()));
                    }
                    sp.setStatus(activeCourt != null ? Enums.PlayerSessionStatus.PLAYING : Enums.PlayerSessionStatus.READY);
                    modified.add(sp);
                } else if (prev == Enums.PlayerSessionStatus.LEFT || prev == Enums.PlayerSessionStatus.RESTING) {
                    if (sp.getCheckedInAt() == null) {
                        sp.setCheckedInAt(now);
                    }
                    sp.setCheckedOutAt(null);
                    if (isLiveOrStarted) {
                        sp.setFairnessOffset(Math.max(sp.getFairnessOffset(), Math.max(0, baseline - sp.getMatchesPlayed())));
                    }
                    sp.setStatus(activeCourt != null ? Enums.PlayerSessionStatus.PLAYING : Enums.PlayerSessionStatus.READY);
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
            rebuildQueuedMatchesInternal(session, courts, false);
        }

        return buildDetailForClubId(session);
    }

    @Transactional
    public SessionDetailResponse generateMatches(Long sessionId) {
        Session session = requireLockedAuthorizedSession(sessionId);
        if (session.getStatus() == Enums.SessionStatus.ENDED) {
            throw new IllegalStateException("Buổi giao lưu đã kết thúc, không thể xếp thêm lịch.");
        }
        List<Court> courts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(sessionId);
        rebuildQueuedMatchesInternal(session, courts, true);
        session.setStatus(Enums.SessionStatus.LIVE);
        sessionRepository.save(session);
        return buildDetailForClubId(session);
    }

    /**
     * Cancels and permanently deletes a match (no undo).
     * When {@code countMatch} is true, awards {@code +1 matchesPlayed} to all 4 participants
     * without recording scores or affecting win/loss/MVP stats; otherwise discards the match
     * without changing match counts. Immediately promotes the next queued match onto the court.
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
        Long courtId = match.getCourtId();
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

        if (wasPlaying) {
            handlePostMatchCourtTransition(session, courtId);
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

        handlePostMatchCourtTransition(session, match.getCourtId());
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

        List<Court> courts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(sessionId);
        Map<Long, String> courtNames = courts.stream()
                .collect(Collectors.toMap(Court::getId, Court::getName));
        List<Long> restorePids = List.of(
                match.getTeamAP1Id(), match.getTeamAP2Id(), match.getTeamBP1Id(), match.getTeamBP2Id()
        );

        // Guard: prevent restoring a completed match if any of its 4 players is currently PLAYING on another court
        List<Match> allPlaying = matchRepository.findBySessionIdAndStatus(sessionId, Enums.MatchStatus.PLAYING);
        Map<Long, String> busyOnOtherCourts = new HashMap<>();
        for (Match other : allPlaying) {
            if (other.getCourtId().equals(match.getCourtId())) {
                continue; // Match currently on the SAME court will be demoted back to QUEUED below
            }
            String otherCourtName = courtNames.getOrDefault(other.getCourtId(), "Sân khác");
            busyOnOtherCourts.put(other.getTeamAP1Id(), otherCourtName);
            busyOnOtherCourts.put(other.getTeamAP2Id(), otherCourtName);
            busyOnOtherCourts.put(other.getTeamBP1Id(), otherCourtName);
            busyOnOtherCourts.put(other.getTeamBP2Id(), otherCourtName);
        }
        for (Long pid : restorePids) {
            String otherCourt = busyOnOtherCourts.get(pid);
            if (otherCourt != null) {
                String pName = playerRepository.findById(pid).map(Player::getName).orElse("Người chơi");
                throw new IllegalStateException(
                        pName + " đang đánh ở " + otherCourt
                                + " — không thể đưa trận này trở lại sân. Vui lòng đổi người hoặc kết thúc trận ở "
                                + otherCourt + " trước."
                );
            }
        }

        // Demote any currently PLAYING match on the same court back to QUEUED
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

        // Restore target match back to PLAYING (and reopen its court if it had closed)
        courtRepository.findById(match.getCourtId()).ifPresent(c -> {
            if (!c.isActive() || c.isClosingAfterMatch()) {
                c.setActive(true);
                c.setClosingAfterMatch(false);
                courtRepository.save(c);
            }
        });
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
    public SessionDetailResponse swapPlayer(Long sessionId, Long matchId, SwapPlayerRequest req) {
        Session session = requireLockedAuthorizedSession(sessionId);
        if (Objects.equals(req.outPlayerId(), req.inPlayerId())) {
            return buildDetailForClubId(session);
        }
        Match match = matchRepository.findById(matchId)
                .filter(m -> m.getSessionId().equals(sessionId))
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy trận đấu."));

        if (match.getStatus() == Enums.MatchStatus.COMPLETED) {
            throw new IllegalStateException("Không thể đổi người ở trận đã hoàn thành.");
        }

        SessionPlayer inSp = sessionPlayerRepository.findBySessionIdAndPlayerId(sessionId, req.inPlayerId())
                .orElseThrow(() -> new IllegalArgumentException("Người vào thay không có trong danh sách buổi chơi."));

        if (inSp.getStatus() == Enums.PlayerSessionStatus.ABSENT || inSp.getStatus() == Enums.PlayerSessionStatus.LEFT) {
            throw new IllegalStateException("Người vào thay hiện không có mặt trên sân.");
        }

        List<Long> currentFour = List.of(
                match.getTeamAP1Id(), match.getTeamAP2Id(), match.getTeamBP1Id(), match.getTeamBP2Id()
        );
        if (!currentFour.contains(req.outPlayerId())) {
            throw new IllegalArgumentException("Người cần thay không nằm trong trận này.");
        }
        if (currentFour.contains(req.inPlayerId())) {
            throw new IllegalArgumentException("Người vào thay đã có mặt sẵn trong trận này.");
        }

        if (match.getStatus() == Enums.MatchStatus.PLAYING) {
            List<Court> courts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(sessionId);
            Map<Long, String> playingCourts = resolvePlayingCourtByPlayer(sessionId, courts);
            String activeCourt = playingCourts.get(req.inPlayerId());
            if (activeCourt != null) {
                String inName = playerRepository.findById(req.inPlayerId()).map(Player::getName).orElse("Người chơi");
                throw new IllegalStateException(
                        inName + " đang đánh ở " + activeCourt + " — không thể đổi vào trận đang đánh khác."
                );
            }
        }

        if (match.getTeamAP1Id().equals(req.outPlayerId())) match.setTeamAP1Id(req.inPlayerId());
        else if (match.getTeamAP2Id().equals(req.outPlayerId())) match.setTeamAP2Id(req.inPlayerId());
        else if (match.getTeamBP1Id().equals(req.outPlayerId())) match.setTeamBP1Id(req.inPlayerId());
        else if (match.getTeamBP2Id().equals(req.outPlayerId())) match.setTeamBP2Id(req.inPlayerId());
        matchRepository.save(match);

        if (match.getStatus() == Enums.MatchStatus.PLAYING) {
            sessionPlayerRepository.findBySessionIdAndPlayerId(sessionId, req.outPlayerId()).ifPresent(outSp -> {
                if (outSp.getStatus() == Enums.PlayerSessionStatus.PLAYING) {
                    outSp.setStatus(Enums.PlayerSessionStatus.READY);
                    sessionPlayerRepository.save(outSp);
                }
            });
            if (inSp.getStatus() == Enums.PlayerSessionStatus.READY || inSp.getStatus() == Enums.PlayerSessionStatus.RESTING) {
                inSp.setStatus(Enums.PlayerSessionStatus.PLAYING);
                sessionPlayerRepository.save(inSp);
            }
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
        List<Court> courts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(sessionId);
        boolean anyActive = false;
        for (Court c : courts) {
            c.setClosingAfterMatch(false);
            if (c.isActive()) anyActive = true;
        }
        if (!anyActive && !courts.isEmpty()) {
            courts.get(0).setActive(true);
        }
        courtRepository.saveAll(courts);
        session.setStatus(Enums.SessionStatus.DRAFT);
        sessionRepository.save(session);
        return buildDetailForClubId(session);
    }

    /**
     * Adds a new court to an active or draft session mid-way (up to 12 courts) and immediately
     * assigns resting players to start on it if the session is already LIVE.
     */
    @Transactional
    public SessionDetailResponse addCourt(Long sessionId, AddCourtRequest req) {
        Session session = requireLockedAuthorizedSession(sessionId);
        if (session.getStatus() == Enums.SessionStatus.ENDED) {
            throw new IllegalStateException("Buổi giao lưu đã kết thúc, không thể thêm sân.");
        }
        List<Court> courts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(sessionId);
        if (courts.size() >= 12) {
            throw new IllegalStateException("Mỗi buổi chỉ hỗ trợ tối đa 12 sân.");
        }
        int nextOrder = courts.stream().mapToInt(Court::getDisplayOrder).max().orElse(0) + 1;
        String name = (req != null && req.name() != null && !req.name().isBlank())
                ? req.name().trim()
                : "Sân " + (courts.size() + 1);
        boolean active = req == null || req.active() == null || req.active();

        Court court = new Court();
        court.setSessionId(sessionId);
        court.setName(name);
        court.setDisplayOrder(nextOrder);
        court.setActive(active);
        court.setClosingAfterMatch(false);
        court.setScheduledOpenTime(req != null ? normalizeTimeHHMM(req.scheduledOpenTime()) : null);
        court.setScheduledCloseTime(req != null ? normalizeTimeHHMM(req.scheduledCloseTime()) : null);
        courtRepository.save(court);

        if (session.getStatus() == Enums.SessionStatus.LIVE && active) {
            List<Court> updatedCourts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(sessionId);
            rebuildQueuedMatchesInternal(session, updatedCourts, false);
        }
        return buildDetailForClubId(session);
    }

    /**
     * Updates a court's live operational state:
     * - {@code OPEN}: opens the court (or cancels pending close) and assigns idle players immediately if LIVE.
     * - {@code CLOSE_AFTER_MATCH}: marks a playing court to auto-close once its current match finishes (or closes immediately if empty).
     * - {@code CLOSE_NOW}: closes an empty court immediately and redistributes queued players to open courts.
     */
    @Transactional
    public SessionDetailResponse updateCourtState(Long sessionId, Long courtId, UpdateCourtStateRequest req) {
        Session session = requireLockedAuthorizedSession(sessionId);
        if (session.getStatus() == Enums.SessionStatus.ENDED) {
            throw new IllegalStateException("Buổi giao lưu đã kết thúc.");
        }
        List<Court> courts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(sessionId);
        Court target = courts.stream()
                .filter(c -> c.getId().equals(courtId))
                .findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy sân trong buổi này."));

        String action = req.action().trim().toUpperCase(Locale.ROOT);
        switch (action) {
            case "OPEN" -> {
                target.setActive(true);
                target.setClosingAfterMatch(false);
                courtRepository.save(target);
            }
            case "CLOSE_AFTER_MATCH" -> {
                boolean hasPlaying = !matchRepository
                        .findByCourtIdAndStatusOrderByRoundOrderAscIdAsc(courtId, Enums.MatchStatus.PLAYING)
                        .isEmpty();
                ensureAnotherOpenCourtRemains(courts, courtId);
                if (hasPlaying) {
                    target.setActive(true);
                    target.setClosingAfterMatch(true);
                } else {
                    target.setActive(false);
                    target.setClosingAfterMatch(false);
                }
                courtRepository.save(target);
            }
            case "CLOSE_NOW" -> {
                boolean hasPlaying = !matchRepository
                        .findByCourtIdAndStatusOrderByRoundOrderAscIdAsc(courtId, Enums.MatchStatus.PLAYING)
                        .isEmpty();
                if (hasPlaying) {
                    throw new IllegalStateException(
                            target.getName() + " đang có trận đấu — vui lòng chọn 'Đóng sau trận này' hoặc kết thúc trận trước."
                    );
                }
                ensureAnotherOpenCourtRemains(courts, courtId);
                target.setActive(false);
                target.setClosingAfterMatch(false);
                courtRepository.save(target);
            }
            default -> throw new IllegalArgumentException("Thao tác sân không hợp lệ.");
        }

        if (session.getStatus() == Enums.SessionStatus.LIVE) {
            rebuildQueuedMatchesInternal(session, courts, false);
        }
        return buildDetailForClubId(session);
    }

    private void ensureAnotherOpenCourtRemains(List<Court> courts, Long closingCourtId) {
        long remainingOpen = courts.stream()
                .filter(c -> !c.getId().equals(closingCourtId))
                .filter(c -> c.isActive() && !c.isClosingAfterMatch())
                .count();
        if (remainingOpen < 1) {
            throw new IllegalStateException(
                    "Cần giữ ít nhất 1 sân đang mở (nếu muốn nghỉ, hãy bấm 'Kết thúc sân')."
            );
        }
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
        playerRepository.deleteOrphanedGuestsByClubId(clubId);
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
        playerRepository.deleteOrphanedGuestsByClubId(clubId);
    }

    private void handlePostMatchCourtTransition(Session session, Long courtId) {
        Court court = courtRepository.findById(courtId).orElse(null);
        if (court == null) return;
        List<Court> allCourts = courtRepository.findBySessionIdOrderByDisplayOrderAsc(session.getId());
        if (court.isClosingAfterMatch()) {
            court.setActive(false);
            court.setClosingAfterMatch(false);
            courtRepository.save(court);
            if (session.getStatus() == Enums.SessionStatus.LIVE) {
                rebuildQueuedMatchesInternal(session, allCourts, false);
            }
            return;
        }
        boolean promoted = court.isActive() && promoteNextMatchOnCourt(session.getId(), courtId);
        if (session.getStatus() == Enums.SessionStatus.LIVE) {
            // If the pre-generated next match was missing, stale, or conflicted with another active court,
            // or another open court was waiting idle -> dynamically pair from currently FREE players right now!
            if (!promoted || hasAnyEmptyActiveCourt(session.getId(), allCourts)) {
                rebuildQueuedMatchesInternal(session, allCourts, false);
            }
        }
    }

    private boolean hasAnyEmptyActiveCourt(Long sessionId, List<Court> courts) {
        Set<Long> playingCourtIds = matchRepository.findBySessionIdAndStatus(sessionId, Enums.MatchStatus.PLAYING)
                .stream()
                .map(Match::getCourtId)
                .collect(Collectors.toSet());
        return courts.stream()
                .filter(c -> c.isActive() && !c.isClosingAfterMatch())
                .anyMatch(c -> !playingCourtIds.contains(c.getId()));
    }

    private void rebuildQueuedMatchesInternal(Session session, List<Court> courts, boolean failIfUnderFour) {
        Long sessionId = session.getId();
        List<Court> schedulableCourts = courts.stream()
                .filter(c -> c.isActive() && !c.isClosingAfterMatch())
                .toList();

        List<SessionPlayer> allParticipants = sessionPlayerRepository.findBySessionId(sessionId);
        List<SessionPlayer> activeParticipants = allParticipants.stream()
                .filter(sp -> sp.getStatus() == Enums.PlayerSessionStatus.READY
                        || sp.getStatus() == Enums.PlayerSessionStatus.PLAYING)
                .toList();

        matchRepository.deleteBySessionIdAndStatus(sessionId, Enums.MatchStatus.QUEUED);
        matchRepository.flush();

        if (schedulableCourts.isEmpty()) {
            if (failIfUnderFour) {
                throw new IllegalStateException("Cần mở ít nhất 1 sân trước khi xếp lịch thi đấu.");
            }
            return;
        }

        if (activeParticipants.size() < 4) {
            if (failIfUnderFour) {
                throw new IllegalStateException("Cần ít nhất 4 người chơi đã có mặt tại sân để ghép cặp.");
            }
            return;
        }

        List<Match> existingMatches = matchRepository.findBySessionIdOrderByRoundOrderAscIdAsc(sessionId);
        Set<Long> currentlyPlayingPlayerIds = new HashSet<>();
        Set<Long> courtsCurrentlyPlaying = new HashSet<>();
        Map<String, Integer> partnerCounts = new HashMap<>();
        Map<String, Integer> foursomeCounts = new HashMap<>();
        int maxRound = 0;

        for (Match m : existingMatches) {
            maxRound = Math.max(maxRound, m.getRoundOrder());
            partnerCounts.merge(PairingEngine.pairKey(m.getTeamAP1Id(), m.getTeamAP2Id()), 1, Integer::sum);
            partnerCounts.merge(PairingEngine.pairKey(m.getTeamBP1Id(), m.getTeamBP2Id()), 1, Integer::sum);
            foursomeCounts.merge(
                    PairingEngine.foursomeKey(m.getTeamAP1Id(), m.getTeamAP2Id(), m.getTeamBP1Id(), m.getTeamBP2Id()),
                    1, Integer::sum
            );
            if (m.getStatus() == Enums.MatchStatus.PLAYING) {
                courtsCurrentlyPlaying.add(m.getCourtId());
                currentlyPlayingPlayerIds.add(m.getTeamAP1Id());
                currentlyPlayingPlayerIds.add(m.getTeamAP2Id());
                currentlyPlayingPlayerIds.add(m.getTeamBP1Id());
                currentlyPlayingPlayerIds.add(m.getTeamBP2Id());
            }
        }

        Map<Long, Player> playersById = playerRepository.findAllById(
                activeParticipants.stream().map(SessionPlayer::getPlayerId).toList()
        ).stream().collect(Collectors.toMap(Player::getId, Function.identity()));

        // Step 1: If any active court is currently empty (e.g. newly opened Sân 2 at 8:00),
        // immediately start a PLAYING match using exclusively resting/idle players so no one double-books.
        List<Long> emptyActiveCourtIds = schedulableCourts.stream()
                .map(Court::getId)
                .filter(id -> !courtsCurrentlyPlaying.contains(id))
                .toList();

        if (!emptyActiveCourtIds.isEmpty()) {
            List<PairingEngine.PlayerCandidate> idleCandidates = activeParticipants.stream()
                    .filter(sp -> !currentlyPlayingPlayerIds.contains(sp.getPlayerId()))
                    .map(sp -> {
                        Player p = playersById.get(sp.getPlayerId());
                        double rating = p != null ? p.getRecRating().doubleValue() : 3.0;
                        int effectiveMatches = sp.getMatchesPlayed() + sp.getFairnessOffset();
                        long lastMs = sp.getLastPlayedAt() != null ? sp.getLastPlayedAt().toEpochMilli() : 0L;
                        return new PairingEngine.PlayerCandidate(
                                sp.getPlayerId(), rating, effectiveMatches, sp.getAssignedCourtId(), lastMs
                        );
                    })
                    .toList();

            if (idleCandidates.size() >= 4) {
                int immediateRound = maxRound + 1;
                List<PairingEngine.GeneratedMatch> immediate = pairingEngine.generateImmediateMatches(
                        idleCandidates,
                        emptyActiveCourtIds,
                        session.getCourtRotationMode(),
                        session.getBalancedRatio(),
                        immediateRound,
                        partnerCounts,
                        foursomeCounts
                );
                if (!immediate.isEmpty()) {
                    Instant now = Instant.now();
                    List<Match> immediateMatches = new ArrayList<>(immediate.size());
                    Set<Long> promotedPlayerIds = new HashSet<>();
                    for (PairingEngine.GeneratedMatch gm : immediate) {
                        Match m = new Match();
                        m.setSessionId(sessionId);
                        m.setCourtId(gm.courtId());
                        m.setRoundOrder(gm.roundOrder());
                        m.setMatchType(gm.matchType());
                        m.setTeamAP1Id(gm.teamAP1Id());
                        m.setTeamAP2Id(gm.teamAP2Id());
                        m.setTeamBP1Id(gm.teamBP1Id());
                        m.setTeamBP2Id(gm.teamBP2Id());
                        m.setScoreStatus(Enums.ScoreStatus.PENDING);
                        m.setStatus(Enums.MatchStatus.PLAYING);
                        m.setStartedAt(now);
                        immediateMatches.add(m);

                        Collections.addAll(promotedPlayerIds,
                                gm.teamAP1Id(), gm.teamAP2Id(), gm.teamBP1Id(), gm.teamBP2Id());
                        partnerCounts.merge(PairingEngine.pairKey(gm.teamAP1Id(), gm.teamAP2Id()), 1, Integer::sum);
                        partnerCounts.merge(PairingEngine.pairKey(gm.teamBP1Id(), gm.teamBP2Id()), 1, Integer::sum);
                        foursomeCounts.merge(
                                PairingEngine.foursomeKey(gm.teamAP1Id(), gm.teamAP2Id(), gm.teamBP1Id(), gm.teamBP2Id()),
                                1, Integer::sum
                        );
                    }
                    matchRepository.saveAll(immediateMatches);
                    List<SessionPlayer> promotedSps = sessionPlayerRepository
                            .findBySessionIdAndPlayerIdIn(sessionId, promotedPlayerIds);
                    for (SessionPlayer sp : promotedSps) {
                        if (sp.getStatus() == Enums.PlayerSessionStatus.READY
                                || sp.getStatus() == Enums.PlayerSessionStatus.RESTING) {
                            sp.setStatus(Enums.PlayerSessionStatus.PLAYING);
                        }
                    }
                    sessionPlayerRepository.saveAll(promotedSps);
                    currentlyPlayingPlayerIds.addAll(promotedPlayerIds);
                    maxRound = Math.max(maxRound, immediateRound);
                }
            }
        }

        // Step 2: Generate upcoming QUEUED rounds across all currently active courts.
        List<PairingEngine.PlayerCandidate> candidates = activeParticipants.stream()
                .map(sp -> {
                    Player p = playersById.get(sp.getPlayerId());
                    double rating = p != null ? p.getRecRating().doubleValue() : 3.0;
                    int inProgress = currentlyPlayingPlayerIds.contains(sp.getPlayerId()) ? 1 : 0;
                    int effectiveMatches = sp.getMatchesPlayed() + sp.getFairnessOffset() + inProgress;
                    long lastMs = sp.getLastPlayedAt() != null ? sp.getLastPlayedAt().toEpochMilli() : 0L;
                    return new PairingEngine.PlayerCandidate(
                            sp.getPlayerId(), rating, effectiveMatches, sp.getAssignedCourtId(), lastMs
                    );
                })
                .toList();

        List<Long> schedulableCourtIds = schedulableCourts.stream().map(Court::getId).toList();
        List<PairingEngine.GeneratedMatch> generated = pairingEngine.generateSchedule(
                candidates,
                schedulableCourtIds,
                session.getCourtRotationMode(),
                session.getDurationMinutes(),
                session.getMinutesPerMatch(),
                session.getBalancedRatio(),
                maxRound + 1,
                partnerCounts,
                foursomeCounts
        );

        List<Match> toInsert = new ArrayList<>(generated.size());
        for (PairingEngine.GeneratedMatch gm : generated) {
            Match m = new Match();
            m.setSessionId(sessionId);
            m.setCourtId(gm.courtId());
            m.setRoundOrder(gm.roundOrder());
            m.setMatchType(gm.matchType());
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

    /**
     * Maps each player currently inside a {@code PLAYING} match to the name of the court they are on.
     */
    private Map<Long, String> resolvePlayingCourtByPlayer(Long sessionId, List<Court> courts) {
        Map<Long, String> courtNames = courts.stream()
                .collect(Collectors.toMap(Court::getId, Court::getName));
        List<Match> playingMatches = matchRepository.findBySessionIdAndStatus(sessionId, Enums.MatchStatus.PLAYING);
        Map<Long, String> map = new HashMap<>();
        for (Match m : playingMatches) {
            String cName = courtNames.getOrDefault(m.getCourtId(), "Sân");
            map.put(m.getTeamAP1Id(), cName);
            map.put(m.getTeamAP2Id(), cName);
            map.put(m.getTeamBP1Id(), cName);
            map.put(m.getTeamBP2Id(), cName);
        }
        return map;
    }

    /**
     * Computes the effective match baseline of already checked-in active players so a latecomer
     * joining mid-session starts at parity (zero catch-up, never jumping ahead of on-time bench players).
     */
    private int computeNoCatchUpBaseline(List<SessionPlayer> existingSps, Set<Long> currentlyPlayingIds) {
        List<SessionPlayer> active = existingSps.stream()
                .filter(sp -> sp.getStatus() == Enums.PlayerSessionStatus.READY
                        || sp.getStatus() == Enums.PlayerSessionStatus.PLAYING)
                .toList();
        if (active.isEmpty()) {
            return 0;
        }
        double avg = active.stream()
                .mapToInt(sp -> sp.getMatchesPlayed()
                        + sp.getFairnessOffset()
                        + (currentlyPlayingIds.contains(sp.getPlayerId()) ? 1 : 0))
                .average()
                .orElse(0.0);
        return (int) Math.ceil(avg);
    }

    private Instant nowVietnamInstant() {
        return ZonedDateTime.now(VIETNAM_ZONE).toInstant();
    }

    /**
     * Compares a player's real-time check-in timestamp against the session's scheduled date/time
     * in Vietnam timezone (Asia/Ho_Chi_Minh): strictly more than 20 minutes after start is flagged late;
     * earlier or within 20 minutes is early / on-time.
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
        playerRepository.deleteOrphanedGuestsByClubId(clubId);
    }

    private void validateCourtOwnership(Long assignedCourtId, List<Court> sessionCourts) {
        if (assignedCourtId == null) return;
        boolean belongs = sessionCourts.stream().anyMatch(c -> c.getId().equals(assignedCourtId));
        if (!belongs) {
            throw new IllegalArgumentException("Sân được chọn không thuộc buổi chơi này.");
        }
    }

    /**
     * Promotes the immediate next queued match on {@code courtId} ONLY if it is conflict-free
     * with all other currently PLAYING courts AND strictly fair against idle bench players.
     * Returns {@code false} if no clean queued match exists so the caller dynamically regenerates
     * a strictly fair match from currently free players instead of leaving the court empty.
     */
    private boolean promoteNextMatchOnCourt(Long sessionId, Long courtId) {
        List<Match> queued = matchRepository.findByCourtIdAndStatusOrderByRoundOrderAscIdAsc(
                courtId, Enums.MatchStatus.QUEUED);
        if (queued.isEmpty()) return false;

        Set<Long> busyPlayerIds = new HashSet<>();
        for (Match playing : matchRepository.findBySessionIdAndStatus(sessionId, Enums.MatchStatus.PLAYING)) {
            busyPlayerIds.add(playing.getTeamAP1Id());
            busyPlayerIds.add(playing.getTeamAP2Id());
            busyPlayerIds.add(playing.getTeamBP1Id());
            busyPlayerIds.add(playing.getTeamBP2Id());
        }

        List<SessionPlayer> allSps = sessionPlayerRepository.findBySessionId(sessionId);
        Map<Long, SessionPlayer> spById = allSps.stream()
                .collect(Collectors.toMap(SessionPlayer::getPlayerId, Function.identity()));

        // Check only the very first queued match (matching the "Sắp tới lượt" preview);
        // if it conflicts or is no longer fair vs. free bench players, return false to dynamically re-pair!
        Match next = queued.get(0);
        List<Long> pids = List.of(
                next.getTeamAP1Id(), next.getTeamAP2Id(),
                next.getTeamBP1Id(), next.getTeamBP2Id()
        );
        for (Long pid : pids) {
            SessionPlayer sp = spById.get(pid);
            if (sp == null
                    || sp.getStatus() == Enums.PlayerSessionStatus.ABSENT
                    || sp.getStatus() == Enums.PlayerSessionStatus.LEFT
                    || busyPlayerIds.contains(pid)) {
                return false;
            }
        }

        // Verify strict fairness: no idle bench player should have strictly fewer effective matches
        // than the highest effective match count among the 4 players being promoted.
        Set<Long> nextSet = new HashSet<>(pids);
        int maxEffInNext = pids.stream()
                .mapToInt(pid -> {
                    SessionPlayer sp = spById.get(pid);
                    return sp.getMatchesPlayed() + sp.getFairnessOffset();
                })
                .max()
                .orElse(0);
        int minEffOnBench = allSps.stream()
                .filter(sp -> (sp.getStatus() == Enums.PlayerSessionStatus.READY
                        || sp.getStatus() == Enums.PlayerSessionStatus.PLAYING))
                .filter(sp -> !busyPlayerIds.contains(sp.getPlayerId()))
                .filter(sp -> !nextSet.contains(sp.getPlayerId()))
                .mapToInt(sp -> sp.getMatchesPlayed() + sp.getFairnessOffset())
                .min()
                .orElse(Integer.MAX_VALUE);
        if (minEffOnBench < maxEffInNext) {
            return false;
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

    private String normalizeTimeHHMM(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return null;
        return trimmed.matches("^\\d{2}:\\d{2}$") ? trimmed : null;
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
                .map(c -> new CourtView(
                        c.getId(), c.getName(), c.getDisplayOrder(),
                        c.isActive(), c.isClosingAfterMatch(),
                        c.getScheduledOpenTime(), c.getScheduledCloseTime()
                ))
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
                            p != null && p.isGuest(),
                            sp.getAssignedCourtId(),
                            sp.getStatus(),
                            sp.isTicketPaid(),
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
                        courtNames.getOrDefault(m.getCourtId(), "Sân"),
                        m.getRoundOrder(),
                        m.getMatchType(),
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
                s.getId(), s.getClubId(), s.getTitle(), s.getMode(), s.getCourtRotationMode(),
                s.getDurationMinutes(), s.getTargetScore(), s.getMinutesPerMatch(),
                s.getMaxPlayersPerCourt(), s.getBalancedRatio(),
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
