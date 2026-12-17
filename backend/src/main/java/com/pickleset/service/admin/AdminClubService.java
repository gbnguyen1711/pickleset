package com.pickleset.service.admin;

import com.pickleset.domain.*;
import com.pickleset.repository.*;
import com.pickleset.web.admin.AdminDtos.*;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Administrative service for inspecting clubs, transferring club ownership, force-closing
 * stale LIVE sessions, and safely deleting clubs without violating {@code matches -> players} FKs.
 */
@Service
public class AdminClubService {
    private static final int MAX_PAGE_SIZE = 100;

    private final ClubRepository clubRepository;
    private final ClubAdminRepository clubAdminRepository;
    private final UserRepository userRepository;
    private final PlayerRepository playerRepository;
    private final SessionRepository sessionRepository;
    private final SessionPlayerRepository sessionPlayerRepository;
    private final MatchRepository matchRepository;
    private final AdminAuditService auditService;

    public AdminClubService(ClubRepository clubRepository, ClubAdminRepository clubAdminRepository,
                            UserRepository userRepository, PlayerRepository playerRepository,
                            SessionRepository sessionRepository, SessionPlayerRepository sessionPlayerRepository,
                            MatchRepository matchRepository, AdminAuditService auditService) {
        this.clubRepository = clubRepository;
        this.clubAdminRepository = clubAdminRepository;
        this.userRepository = userRepository;
        this.playerRepository = playerRepository;
        this.sessionRepository = sessionRepository;
        this.sessionPlayerRepository = sessionPlayerRepository;
        this.matchRepository = matchRepository;
        this.auditService = auditService;
    }

    @Transactional(readOnly = true)
    public PageResponse<AdminClubSummary> listClubs(int page, int size, String search) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(MAX_PAGE_SIZE, size));
        String normalizedSearch = search != null ? search.trim() : null;

        Page<Club> result = clubRepository.searchAdminClubs(normalizedSearch, PageRequest.of(safePage, safeSize));
        List<Club> clubs = result.getContent();
        if (clubs.isEmpty()) {
            return new PageResponse<>(List.of(), result.getNumber(), result.getSize(),
                    result.getTotalElements(), result.getTotalPages());
        }

        List<Long> clubIds = clubs.stream().map(Club::getId).toList();
        Set<Long> ownerIds = clubs.stream().map(Club::getOwnerId).collect(Collectors.toSet());

        Map<Long, User> ownersById = userRepository.findAllById(ownerIds).stream()
                .collect(Collectors.toMap(User::getId, Function.identity()));

        Map<Long, Long> playerCounts = new HashMap<>();
        for (Object[] row : playerRepository.countByClubIds(clubIds)) {
            playerCounts.put((Long) row[0], (Long) row[1]);
        }

        Map<Long, Long> sessionCounts = new HashMap<>();
        for (Object[] row : sessionRepository.countByClubIds(clubIds)) {
            sessionCounts.put((Long) row[0], (Long) row[1]);
        }

        Set<Long> liveClubIds = new HashSet<>(sessionRepository.findClubIdsByStatus(clubIds, Enums.SessionStatus.LIVE));

        List<AdminClubSummary> items = clubs.stream()
                .map(c -> toSummary(
                        c,
                        ownersById.get(c.getOwnerId()),
                        playerCounts.getOrDefault(c.getId(), 0L),
                        sessionCounts.getOrDefault(c.getId(), 0L),
                        liveClubIds.contains(c.getId())
                ))
                .toList();

        return new PageResponse<>(items, result.getNumber(), result.getSize(),
                result.getTotalElements(), result.getTotalPages());
    }

    @Transactional(readOnly = true)
    public AdminClubDetailResponse getClubDetail(Long clubId) {
        Club club = clubRepository.findById(clubId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy CLB."));
        User owner = userRepository.findById(club.getOwnerId()).orElse(null);

        List<ClubAdmin> admins = clubAdminRepository.findByClubId(clubId);
        Map<Long, User> adminUsers = userRepository.findAllById(
                admins.stream().map(ClubAdmin::getUserId).toList()
        ).stream().collect(Collectors.toMap(User::getId, Function.identity()));

        List<ClubAdminItem> adminItems = admins.stream()
                .map(a -> {
                    User u = adminUsers.get(a.getUserId());
                    return new ClubAdminItem(
                            a.getUserId(),
                            u != null ? u.getEmail() : "",
                            u != null ? u.getDisplayName() : "",
                            a.getRole()
                    );
                })
                .toList();

        List<Session> allSessions = sessionRepository.findByClubIdOrderByCreatedAtDescIdDesc(clubId);
        boolean hasLive = allSessions.stream().anyMatch(s -> s.getStatus() == Enums.SessionStatus.LIVE);
        List<ClubSessionItem> recentSessions = allSessions.stream()
                .limit(10)
                .map(s -> new ClubSessionItem(
                        s.getId(), s.getTitle(), s.getMode(), s.getStatus(),
                        s.getDurationMinutes(), s.getCreatedAt()
                ))
                .toList();

        long playerCount = playerRepository.findByClubIdOrderByGuestAscNameAsc(clubId).size();
        AdminClubSummary summary = toSummary(club, owner, playerCount, allSessions.size(), hasLive);
        return new AdminClubDetailResponse(summary, adminItems, recentSessions);
    }

    @Transactional
    public AdminClubDetailResponse transferOwner(Long clubId, TransferClubOwnerRequest req, HttpServletRequest httpReq) {
        Club club = clubRepository.findById(clubId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy CLB."));
        User newOwner = userRepository.findByEmailIgnoreCase(req.newOwnerEmail().trim())
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy tài khoản với email chủ CLB mới."));

        if (newOwner.getStatus() != Enums.UserStatus.ACTIVE) {
            throw new IllegalStateException("Không thể chuyển quyền Chủ CLB cho tài khoản đang bị tạm khóa.");
        }
        if (Objects.equals(club.getOwnerId(), newOwner.getId())) {
            throw new IllegalStateException("Tài khoản này hiện đã là Chủ CLB.");
        }

        User oldOwner = userRepository.findById(club.getOwnerId()).orElse(null);
        String oldEmail = oldOwner != null ? oldOwner.getEmail() : String.valueOf(club.getOwnerId());

        // Demote existing HOST entries on this club to CO_HOST
        List<ClubAdmin> existingAdmins = clubAdminRepository.findByClubId(clubId);
        for (ClubAdmin ca : existingAdmins) {
            if (ca.getRole() == Enums.ClubRole.HOST) {
                ca.setRole(Enums.ClubRole.CO_HOST);
                clubAdminRepository.save(ca);
            }
        }

        // Promote or insert the new owner as HOST
        ClubAdmin newHostEntry = clubAdminRepository.findByClubIdAndUserId(clubId, newOwner.getId())
                .orElseGet(() -> {
                    ClubAdmin created = new ClubAdmin();
                    created.setClubId(clubId);
                    created.setUserId(newOwner.getId());
                    return created;
                });
        newHostEntry.setRole(Enums.ClubRole.HOST);
        clubAdminRepository.save(newHostEntry);

        club.setOwnerId(newOwner.getId());
        clubRepository.save(club);

        auditService.logAction(
                "CLUB_OWNERSHIP_TRANSFERRED",
                "CLUB",
                String.valueOf(clubId),
                Map.of("ownerEmail", oldEmail),
                Map.of("ownerEmail", newOwner.getEmail()),
                req.reason(),
                httpReq
        );

        return getClubDetail(clubId);
    }

    @Transactional
    public ClubSessionItem forceCloseSession(Long sessionId, HttpServletRequest httpReq) {
        Session session = sessionRepository.findByIdForUpdate(sessionId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy buổi giao lưu."));

        if (session.getStatus() == Enums.SessionStatus.ENDED) {
            throw new IllegalStateException("Buổi giao lưu này đã kết thúc trước đó.");
        }

        Enums.SessionStatus prevStatus = session.getStatus();

        // Remove unplayed queued matches and close any stuck PLAYING matches cleanly
        matchRepository.deleteBySessionIdAndStatus(sessionId, Enums.MatchStatus.QUEUED);
        List<Match> playingMatches = matchRepository.findBySessionIdAndStatus(sessionId, Enums.MatchStatus.PLAYING);
        Instant now = Instant.now();
        for (Match m : playingMatches) {
            m.setStatus(Enums.MatchStatus.COMPLETED);
            m.setCompletedAt(now);
            if (m.getScoreStatus() == null) {
                m.setScoreStatus(Enums.ScoreStatus.PENDING);
            }
        }
        matchRepository.saveAll(playingMatches);

        List<SessionPlayer> sps = sessionPlayerRepository.findBySessionId(sessionId);
        for (SessionPlayer sp : sps) {
            if (sp.getStatus() == Enums.PlayerSessionStatus.PLAYING) {
                sp.setStatus(Enums.PlayerSessionStatus.READY);
            }
        }
        sessionPlayerRepository.saveAll(sps);

        session.setStatus(Enums.SessionStatus.ENDED);
        session = sessionRepository.save(session);

        auditService.logAction(
                "SESSION_FORCE_CLOSED",
                "SESSION",
                String.valueOf(sessionId),
                Map.of("status", prevStatus.name()),
                Map.of("status", Enums.SessionStatus.ENDED.name()),
                "Đóng cưỡng bức buổi đánh bị treo",
                httpReq
        );

        return new ClubSessionItem(
                session.getId(), session.getTitle(), session.getMode(), session.getStatus(),
                session.getDurationMinutes(), session.getCreatedAt()
        );
    }

    @Transactional
    public void deleteClub(Long clubId, HttpServletRequest httpReq) {
        Club club = clubRepository.findById(clubId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy CLB."));

        String clubName = club.getName();
        // Explicitly remove session matches first so non-cascading matches.team_*_id -> players.id FKs don't block deletion
        sessionRepository.findByClubIdOrderByCreatedAtDescIdDesc(clubId)
                .forEach(s -> matchRepository.deleteBySessionId(s.getId()));
        clubRepository.delete(club);

        auditService.logAction(
                "CLUB_DELETED",
                "CLUB",
                String.valueOf(clubId),
                Map.of("name", clubName, "ownerId", club.getOwnerId()),
                null,
                "Xóa CLB bởi quản trị viên hệ thống",
                httpReq
        );
    }

    private AdminClubSummary toSummary(Club c, User owner, long playerCount, long sessionCount, boolean hasLive) {
        return new AdminClubSummary(
                c.getId(),
                c.getName(),
                c.getPublicSlug(),
                c.getOwnerId(),
                owner != null ? owner.getEmail() : "",
                owner != null ? owner.getDisplayName() : "",
                playerCount,
                sessionCount,
                hasLive,
                c.getCreatedAt()
        );
    }
}
