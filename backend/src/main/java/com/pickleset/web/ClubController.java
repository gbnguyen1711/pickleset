package com.pickleset.web;

import com.pickleset.domain.Club;
import com.pickleset.domain.ClubAdmin;
import com.pickleset.domain.Enums;
import com.pickleset.domain.Player;
import com.pickleset.domain.User;
import com.pickleset.repository.ClubAdminRepository;
import com.pickleset.repository.ClubRepository;
import com.pickleset.repository.MatchRepository;
import com.pickleset.repository.PlayerRepository;
import com.pickleset.repository.SessionRepository;
import com.pickleset.repository.UserRepository;
import com.pickleset.security.ClubAuthorizationService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.security.SecureRandom;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * REST controller for managing clubs, co-host admin roles, and club player rosters.
 * Enforces {@code HOST}-only authorization for destructive or privilege-changing actions
 * (club deletion, adding/removing co-hosts) and {@code HOST}/{@code CO_HOST} access for roster ops.
 */
@RestController
@RequestMapping("/api/clubs")
public class ClubController {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final ClubRepository clubRepository;
    private final ClubAdminRepository clubAdminRepository;
    private final PlayerRepository playerRepository;
    private final SessionRepository sessionRepository;
    private final MatchRepository matchRepository;
    private final UserRepository userRepository;
    private final ClubAuthorizationService authService;

    public ClubController(ClubRepository clubRepository, ClubAdminRepository clubAdminRepository,
                          PlayerRepository playerRepository, SessionRepository sessionRepository,
                          MatchRepository matchRepository, UserRepository userRepository,
                          ClubAuthorizationService authService) {
        this.clubRepository = clubRepository;
        this.clubAdminRepository = clubAdminRepository;
        this.playerRepository = playerRepository;
        this.sessionRepository = sessionRepository;
        this.matchRepository = matchRepository;
        this.userRepository = userRepository;
        this.authService = authService;
    }

    public record CreateClubRequest(@NotBlank @Size(min = 2, max = 120) String name) {}
    public record ClubResponse(Long id, String name, String publicSlug, Enums.ClubRole myRole) {}
    public record AddAdminRequest(@NotBlank @Email String email) {}
    public record AdminResponse(Long userId, String email, String displayName, Enums.ClubRole role) {}

    public record PlayerRequest(
            @NotBlank @Size(min = 1, max = 80) String name,
            Enums.Gender gender,
            @NotNull @DecimalMin("1.00") @DecimalMax("8.00") BigDecimal recRating,
            @DecimalMin("2.000") @DecimalMax("8.000") BigDecimal duprRating,
            Boolean guest,
            @Size(max = 240) String notes
    ) {}

    /** Lists all clubs where the authenticated user is a HOST or CO_HOST, newest first. */
    @GetMapping
    public List<ClubResponse> listMyClubs() {
        Long userId = authService.currentUserId();
        List<ClubAdmin> memberships = clubAdminRepository.findByUserId(userId);
        if (memberships.isEmpty()) return List.of();
        Map<Long, Enums.ClubRole> roleByClub = memberships.stream()
                .collect(Collectors.toMap(ClubAdmin::getClubId, ClubAdmin::getRole));
        return clubRepository.findByIdInOrderByCreatedAtDesc(List.copyOf(roleByClub.keySet())).stream()
                .map(c -> new ClubResponse(c.getId(), c.getName(), c.getPublicSlug(), roleByClub.get(c.getId())))
                .toList();
    }

    /** Creates a new club (capped at the user's dynamic {@code maxClubs} quota) and assigns the creator as HOST. */
    @PostMapping
    @Transactional
    public ClubResponse createClub(@Valid @RequestBody CreateClubRequest req) {
        Long userId = authService.currentUserId();
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy tài khoản."));
        int maxClubs = Math.max(0, user.getMaxClubs());
        long hostedCount = clubAdminRepository.findByUserId(userId).stream()
                .filter(a -> a.getRole() == Enums.ClubRole.HOST)
                .count();
        if (hostedCount >= maxClubs) {
            throw new IllegalStateException("Tài khoản của bạn chỉ được tạo tối đa " + maxClubs + " câu lạc bộ.");
        }
        Club club = new Club();
        club.setName(req.name().trim());
        club.setOwnerId(userId);
        club.setPublicSlug(generateSlug(req.name()));
        club = clubRepository.save(club);

        ClubAdmin admin = new ClubAdmin();
        admin.setClubId(club.getId());
        admin.setUserId(userId);
        admin.setRole(Enums.ClubRole.HOST);
        clubAdminRepository.save(admin);

        return new ClubResponse(club.getId(), club.getName(), club.getPublicSlug(), Enums.ClubRole.HOST);
    }

    /** Permanently deletes a club and its sessions/matches (HOST only). */
    @DeleteMapping("/{clubId}")
    @Transactional
    public ResponseEntity<Void> deleteClub(@PathVariable Long clubId) {
        authService.requireHost(clubId);
        Club club = clubRepository.findById(clubId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy CLB."));
        // Explicitly remove matches before deleting the club so FK constraints on sessions/players don't block
        sessionRepository.findByClubIdOrderByCreatedAtDescIdDesc(clubId)
                .forEach(s -> matchRepository.deleteBySessionId(s.getId()));
        clubRepository.delete(club);
        return ResponseEntity.noContent().build();
    }

    /** Lists all HOST and CO_HOST admins of a club. */
    @GetMapping("/{clubId}/admins")
    public List<AdminResponse> listAdmins(@PathVariable Long clubId) {
        authService.requireAdmin(clubId);
        List<ClubAdmin> admins = clubAdminRepository.findByClubId(clubId);
        Map<Long, User> users = userRepository.findAllById(
                admins.stream().map(ClubAdmin::getUserId).toList()
        ).stream().collect(Collectors.toMap(User::getId, Function.identity()));

        return admins.stream().map(a -> {
            User u = users.get(a.getUserId());
            return new AdminResponse(
                    a.getUserId(),
                    u != null ? u.getEmail() : "",
                    u != null ? u.getDisplayName() : "",
                    a.getRole()
            );
        }).toList();
    }

    /** Grants CO_HOST access to an existing PickleSet user by email (HOST only). */
    @PostMapping("/{clubId}/admins")
    public AdminResponse addCoHost(@PathVariable Long clubId, @Valid @RequestBody AddAdminRequest req) {
        authService.requireHost(clubId);
        User target = userRepository.findByEmailIgnoreCase(req.email().trim())
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy người dùng với email này."));
        if (clubAdminRepository.existsByClubIdAndUserId(clubId, target.getId())) {
            throw new IllegalStateException("Người này đã có quyền quản trị CLB.");
        }
        ClubAdmin admin = new ClubAdmin();
        admin.setClubId(clubId);
        admin.setUserId(target.getId());
        admin.setRole(Enums.ClubRole.CO_HOST);
        clubAdminRepository.save(admin);
        return new AdminResponse(target.getId(), target.getEmail(), target.getDisplayName(), Enums.ClubRole.CO_HOST);
    }

    /** Revokes a CO_HOST's access (HOST only; the club HOST cannot be removed). */
    @DeleteMapping("/{clubId}/admins/{userId}")
    public ResponseEntity<Void> removeCoHost(@PathVariable Long clubId, @PathVariable Long userId) {
        authService.requireHost(clubId);
        ClubAdmin target = clubAdminRepository.findByClubIdAndUserId(clubId, userId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy quản trị viên."));
        if (target.getRole() == Enums.ClubRole.HOST) {
            throw new IllegalStateException("Không thể xóa Chủ CLB (Host).");
        }
        clubAdminRepository.delete(target);
        return ResponseEntity.noContent().build();
    }

    /** Lists all players in a club's roster (regular members first, then guests). */
    @GetMapping("/{clubId}/players")
    public List<Player> listPlayers(@PathVariable Long clubId) {
        authService.requireAdmin(clubId);
        return playerRepository.findByClubIdOrderByGuestAscNameAsc(clubId);
    }

    @PostMapping("/{clubId}/players")
    public Player createPlayer(@PathVariable Long clubId, @Valid @RequestBody PlayerRequest req) {
        authService.requireAdmin(clubId);
        Player p = new Player();
        p.setClubId(clubId);
        applyPlayerFields(p, req);
        return playerRepository.save(p);
    }

    @PutMapping("/{clubId}/players/{playerId}")
    public Player updatePlayer(@PathVariable Long clubId, @PathVariable Long playerId,
                               @Valid @RequestBody PlayerRequest req) {
        authService.requireAdmin(clubId);
        Player p = playerRepository.findById(playerId)
                .filter(existing -> existing.getClubId().equals(clubId))
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy thành viên."));
        applyPlayerFields(p, req);
        return playerRepository.save(p);
    }

    /** Deletes a player from the club roster along with any historical matches referencing them. */
    @DeleteMapping("/{clubId}/players/{playerId}")
    @Transactional
    public ResponseEntity<Void> deletePlayer(@PathVariable Long clubId, @PathVariable Long playerId) {
        authService.requireAdmin(clubId);
        Player p = playerRepository.findById(playerId)
                .filter(existing -> existing.getClubId().equals(clubId))
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy thành viên."));
        matchRepository.deleteAllMatchesInvolvingPlayer(p.getId());
        playerRepository.delete(p);
        return ResponseEntity.noContent().build();
    }

    private void applyPlayerFields(Player p, PlayerRequest req) {
        p.setName(req.name().trim());
        p.setGender(req.gender() != null ? req.gender() : Enums.Gender.UNSPECIFIED);
        p.setRecRating(req.recRating());
        p.setDuprRating(req.duprRating());
        if (req.guest() != null) {
            p.setGuest(req.guest());
        }
        p.setNotes(req.notes() != null ? req.notes().trim() : null);
    }

    /** Builds a URL-safe slug from the club name with a random base-36 suffix to guarantee uniqueness. */
    private String generateSlug(String name) {
        String base = name.toLowerCase().replaceAll("[^a-z0-9]+", "-").replaceAll("(^-|-$)", "");
        if (base.isEmpty()) base = "club";
        if (base.length() > 24) base = base.substring(0, 24);
        return base + "-" + Integer.toString(100000 + RANDOM.nextInt(900000), 36);
    }
}
