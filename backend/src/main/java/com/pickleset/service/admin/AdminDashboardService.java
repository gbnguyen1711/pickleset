package com.pickleset.service.admin;

import com.pickleset.domain.Club;
import com.pickleset.domain.Enums;
import com.pickleset.domain.Player;
import com.pickleset.domain.Session;
import com.pickleset.domain.User;
import com.pickleset.repository.*;
import com.pickleset.web.admin.AdminDtos.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.lang.management.ManagementFactory;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Read-only analytics service powering the {@code /api/admin/overview} dashboard and
 * {@code /api/admin/ratings/analytics} views using 100% live database queries and JVM metrics.
 */
@Service
public class AdminDashboardService {
    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

    private final UserRepository userRepository;
    private final ClubRepository clubRepository;
    private final PlayerRepository playerRepository;
    private final SessionRepository sessionRepository;
    private final MatchRepository matchRepository;
    private final JdbcTemplate jdbcTemplate;

    public AdminDashboardService(UserRepository userRepository, ClubRepository clubRepository,
                                 PlayerRepository playerRepository, SessionRepository sessionRepository,
                                 MatchRepository matchRepository, JdbcTemplate jdbcTemplate) {
        this.userRepository = userRepository;
        this.clubRepository = clubRepository;
        this.playerRepository = playerRepository;
        this.sessionRepository = sessionRepository;
        this.matchRepository = matchRepository;
        this.jdbcTemplate = jdbcTemplate;
    }

    @Transactional(readOnly = true)
    public AdminOverviewResponse getOverview() {
        Instant now = Instant.now();
        Instant sevenDaysAgo = now.minus(7, ChronoUnit.DAYS);

        long totalUsers = userRepository.count();
        long newUsersLast7Days = userRepository.countByCreatedAtGreaterThanEqual(sevenDaysAgo);
        long totalClubs = clubRepository.count();
        long totalSessions = sessionRepository.count();
        long completedMatches = matchRepository.countByStatus(Enums.MatchStatus.COMPLETED);
        long liveSessions = sessionRepository.countByStatus(Enums.SessionStatus.LIVE);

        // Compute 14-day daily growth buckets in Vietnam local time (oldest -> newest)
        LocalDate today = LocalDate.now(VN_ZONE);
        LocalDate startDay = today.minusDays(13);
        Instant rangeStart = startDay.atStartOfDay(VN_ZONE).toInstant();

        Map<LocalDate, Long> usersByDay = new HashMap<>();
        for (User u : userRepository.findByCreatedAtGreaterThanEqual(rangeStart)) {
            LocalDate day = u.getCreatedAt().atZone(VN_ZONE).toLocalDate();
            usersByDay.merge(day, 1L, Long::sum);
        }

        Map<LocalDate, Long> sessionsByDay = new HashMap<>();
        for (Session s : sessionRepository.findByCreatedAtGreaterThanEqual(rangeStart)) {
            LocalDate day = s.getCreatedAt().atZone(VN_ZONE).toLocalDate();
            sessionsByDay.merge(day, 1L, Long::sum);
        }

        List<DailyGrowthPoint> growth = new ArrayList<>(14);
        for (int i = 0; i < 14; i++) {
            LocalDate day = startDay.plusDays(i);
            growth.add(new DailyGrowthPoint(
                    day.toString(),
                    usersByDay.getOrDefault(day, 0L),
                    sessionsByDay.getOrDefault(day, 0L)
            ));
        }

        SystemHealthView health = checkHealth();
        return new AdminOverviewResponse(
                totalUsers, newUsersLast7Days, totalClubs, totalSessions,
                completedMatches, liveSessions, growth, health
        );
    }

    @Transactional(readOnly = true)
    public RatingAnalyticsResponse getRatingAnalytics() {
        long totalPlayers = playerRepository.count();
        long guestPlayers = playerRepository.countByGuestTrue();
        long duprPlayers = playerRepository.countByDuprRatingIsNotNull();

        List<RatingBucketView> distribution = List.of(
                new RatingBucketView("< 2.5",
                        playerRepository.countByRecRatingLessThan(new BigDecimal("2.50"))),
                new RatingBucketView("2.5 - 3.0",
                        playerRepository.countByRecRatingGreaterThanEqualAndRecRatingLessThan(
                                new BigDecimal("2.50"), new BigDecimal("3.00"))),
                new RatingBucketView("3.0 - 3.5",
                        playerRepository.countByRecRatingGreaterThanEqualAndRecRatingLessThan(
                                new BigDecimal("3.00"), new BigDecimal("3.50"))),
                new RatingBucketView("3.5 - 4.0",
                        playerRepository.countByRecRatingGreaterThanEqualAndRecRatingLessThanEqual(
                                new BigDecimal("3.50"), new BigDecimal("4.00"))),
                new RatingBucketView("> 4.0",
                        playerRepository.countByRecRatingGreaterThan(new BigDecimal("4.00")))
        );

        List<Player> top = playerRepository.findTop20ByOrderByRecRatingDescNameAsc();
        Set<Long> clubIds = top.stream().map(Player::getClubId).collect(Collectors.toSet());
        Map<Long, String> clubNames = clubIds.isEmpty()
                ? Map.of()
                : clubRepository.findAllById(clubIds).stream()
                        .collect(Collectors.toMap(Club::getId, Club::getName));

        List<TopPlayerRatingView> topViews = top.stream()
                .map(p -> new TopPlayerRatingView(
                        p.getId(),
                        p.getName(),
                        clubNames.getOrDefault(p.getClubId(), "—"),
                        p.getRecRating(),
                        p.getDuprRating(),
                        p.isGuest()
                ))
                .toList();

        return new RatingAnalyticsResponse(totalPlayers, guestPlayers, duprPlayers, distribution, topViews);
    }

    private SystemHealthView checkHealth() {
        String dbStatus = "OK";
        try {
            Integer probe = jdbcTemplate.queryForObject("SELECT 1", Integer.class);
            if (probe == null || probe != 1) {
                dbStatus = "ERROR";
            }
        } catch (Exception e) {
            dbStatus = "ERROR";
        }
        long uptimeSeconds = ManagementFactory.getRuntimeMXBean().getUptime() / 1000L;
        Runtime rt = Runtime.getRuntime();
        long usedMb = (rt.totalMemory() - rt.freeMemory()) / (1024L * 1024L);
        long maxMb = rt.maxMemory() / (1024L * 1024L);
        return new SystemHealthView(dbStatus, uptimeSeconds, usedMb, maxMb);
    }
}
