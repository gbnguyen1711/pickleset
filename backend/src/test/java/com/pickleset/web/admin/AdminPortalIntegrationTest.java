package com.pickleset.web.admin;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pickleset.domain.Enums;
import com.pickleset.domain.User;
import com.pickleset.repository.UserRepository;
import com.pickleset.service.admin.SystemSettingService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * End-to-end integration tests covering all 6 Stage 3 Admin Portal API modules, RBAC boundaries
 * (USER / SUPPORT / MODERATOR / SUPER_ADMIN), Anti-Footgun guards, club ownership transfer,
 * LIVE session force-close, safe club deletion with matches, settings/public-config, and CSV export.
 */
@SpringBootTest
@AutoConfigureMockMvc
class AdminPortalIntegrationTest {

    @Autowired
    private MockMvc mvc;

    @Autowired
    private ObjectMapper mapper;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private SystemSettingService systemSettingService;

    @AfterEach
    void restoreSettings() {
        systemSettingService.upsertSetting(SystemSettingService.KEY_MAINTENANCE_MODE, "false", null, null);
        systemSettingService.upsertSetting(SystemSettingService.KEY_ENABLE_REGISTRATION, "true", null, null);
        systemSettingService.upsertSetting(SystemSettingService.KEY_ENABLE_DUPR_RATING, "true", null, null);
        systemSettingService.upsertSetting(SystemSettingService.KEY_DEFAULT_MAX_CLUBS, "10", null, null);
        systemSettingService.updateAnnouncement(false, "", "info", null);
    }

    @Test
    void fullAdminPortalRbacWorkflowAcrossAllSixModules() throws Exception {
        // Setup 4 accounts with distinct SystemRoles
        Account superAdmin = registerAccount("sa_s3@pickleset.vn", "pass1234", "Super Admin");
        Account moderator = registerAccount("mod_s3@pickleset.vn", "pass1234", "Moderator");
        Account support = registerAccount("sup_s3@pickleset.vn", "pass1234", "Support");
        Account playerHost = registerAccount("owner_s3@pickleset.vn", "pass1234", "Chủ Sân A");
        Account newOwner = registerAccount("newowner_s3@pickleset.vn", "pass1234", "Chủ Sân B");

        setRole(superAdmin.id, Enums.SystemRole.SUPER_ADMIN);
        setRole(moderator.id, Enums.SystemRole.MODERATOR);
        setRole(support.id, Enums.SystemRole.SUPPORT);

        // Owner creates a club, adds 4 players, creates and starts a LIVE session with matches
        MvcResult clubRes = mvc.perform(post("/api/clubs")
                        .header("Authorization", "Bearer " + playerHost.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("name", "CLB Test Admin"))))
                .andExpect(status().isOk())
                .andReturn();
        long clubId = mapper.readTree(clubRes.getResponse().getContentAsString()).get("id").asLong();

        List<Long> pids = new ArrayList<>();
        double[] ratings = {2.3, 2.8, 3.4, 4.2};
        for (int i = 0; i < 4; i++) {
            MvcResult pr = mvc.perform(post("/api/clubs/" + clubId + "/players")
                            .header("Authorization", "Bearer " + playerHost.token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(mapper.writeValueAsString(Map.of(
                                    "name", "VĐV Admin " + (i + 1),
                                    "recRating", ratings[i],
                                    "duprRating", i == 3 ? 4.25 : 3.1
                            ))))
                    .andExpect(status().isOk())
                    .andReturn();
            pids.add(mapper.readTree(pr.getResponse().getContentAsString()).get("id").asLong());
        }

        MvcResult sesRes = mvc.perform(post("/api/clubs/" + clubId + "/sessions")
                        .header("Authorization", "Bearer " + playerHost.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "title", "Buổi Treo Live",
                                "mode", "CLUB",
                                "courtRotationMode", "SHARED_POOL",
                                "durationMinutes", 60,
                                "courtNames", List.of("Sân 1"),
                                "playerIds", pids
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        long sessionId = mapper.readTree(sesRes.getResponse().getContentAsString()).get("session").get("id").asLong();

        mvc.perform(post("/api/sessions/" + sessionId + "/generate")
                        .header("Authorization", "Bearer " + playerHost.token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.status").value("LIVE"));

        // --- 1. Overview & Health (SUPPORT allowed, USER forbidden) ---
        mvc.perform(get("/api/admin/overview").header("Authorization", "Bearer " + playerHost.token))
                .andExpect(status().isForbidden());

        mvc.perform(get("/api/admin/overview").header("Authorization", "Bearer " + support.token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalUsers", greaterThanOrEqualTo(5)))
                .andExpect(jsonPath("$.liveSessions", greaterThanOrEqualTo(1)))
                .andExpect(jsonPath("$.growth14Days", hasSize(14)))
                .andExpect(jsonPath("$.health.databaseStatus").value("OK"));

        // --- 2. SUPPORT is strictly read-only ---
        mvc.perform(get("/api/admin/users").header("Authorization", "Bearer " + support.token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].passwordHash").doesNotExist());

        mvc.perform(patch("/api/admin/users/" + playerHost.id + "/status")
                        .header("Authorization", "Bearer " + support.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("status", "SUSPENDED", "reason", "Test"))))
                .andExpect(status().isForbidden());

        mvc.perform(get("/api/admin/audit-logs").header("Authorization", "Bearer " + support.token))
                .andExpect(status().isForbidden());

        // --- 3. MODERATOR powers & boundaries ---
        // Can update quota/tier
        mvc.perform(patch("/api/admin/users/" + playerHost.id + "/quota")
                        .header("Authorization", "Bearer " + moderator.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "maxClubs", 25, "planTier", "PRO", "reason", "Nâng cấp gói Pro"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.maxClubs").value(25))
                .andExpect(jsonPath("$.planTier").value("PRO"));

        // Can force-logout -> old JWT immediately returns 401
        mvc.perform(post("/api/admin/users/" + newOwner.id + "/force-logout")
                        .header("Authorization", "Bearer " + moderator.token))
                .andExpect(status().isNoContent());

        mvc.perform(get("/api/clubs").header("Authorization", "Bearer " + newOwner.token))
                .andExpect(status().isUnauthorized());

        // Can suspend & reactivate user
        mvc.perform(patch("/api/admin/users/" + playerHost.id + "/status")
                        .header("Authorization", "Bearer " + moderator.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("status", "SUSPENDED", "reason", "Spam"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("SUSPENDED"));

        mvc.perform(get("/api/clubs").header("Authorization", "Bearer " + playerHost.token))
                .andExpect(status().isUnauthorized()); // tokenVersion incremented on suspension!

        mvc.perform(patch("/api/admin/users/" + playerHost.id + "/status")
                        .header("Authorization", "Bearer " + moderator.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("status", "ACTIVE", "reason", "Mở khóa"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACTIVE"));

        // MODERATOR cannot change SystemRole or edit SystemSettings
        mvc.perform(patch("/api/admin/users/" + support.id + "/role")
                        .header("Authorization", "Bearer " + moderator.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("systemRole", "SUPER_ADMIN"))))
                .andExpect(status().isForbidden());

        // --- 4. Clubs: detail, transfer-owner, force-close session, ratings analytics, delete club ---
        mvc.perform(get("/api/admin/clubs/" + clubId).header("Authorization", "Bearer " + moderator.token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.club.hasLiveSession").value(true))
                .andExpect(jsonPath("$.recentSessions", hasSize(1)));

        mvc.perform(patch("/api/admin/clubs/" + clubId + "/transfer-owner")
                        .header("Authorization", "Bearer " + moderator.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "newOwnerEmail", newOwner.email,
                                "reason", "Chuyển giao CLB"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.club.ownerEmail").value(newOwner.email));

        mvc.perform(post("/api/admin/sessions/" + sessionId + "/force-close")
                        .header("Authorization", "Bearer " + moderator.token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ENDED"));

        mvc.perform(get("/api/admin/ratings/analytics").header("Authorization", "Bearer " + support.token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalPlayers", greaterThanOrEqualTo(4)))
                .andExpect(jsonPath("$.distribution", hasSize(5)))
                .andExpect(jsonPath("$.topPlayers", not(empty())));

        // Safe delete club even with matches referencing players
        mvc.perform(delete("/api/admin/clubs/" + clubId).header("Authorization", "Bearer " + moderator.token))
                .andExpect(status().isNoContent());

        // --- 5. SUPER_ADMIN Anti-Footgun + Settings + Public Config + Audit Logs CSV ---
        // Cannot self-suspend or self-demote
        mvc.perform(patch("/api/admin/users/" + superAdmin.id + "/status")
                        .header("Authorization", "Bearer " + superAdmin.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("status", "SUSPENDED"))))
                .andExpect(status().isConflict());

        mvc.perform(patch("/api/admin/users/" + superAdmin.id + "/role")
                        .header("Authorization", "Bearer " + superAdmin.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("systemRole", "USER"))))
                .andExpect(status().isConflict());

        // Demote moderator -> USER revokes moderator's JWT immediately
        mvc.perform(patch("/api/admin/users/" + moderator.id + "/role")
                        .header("Authorization", "Bearer " + superAdmin.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("systemRole", "USER", "reason", "Hạ quyền"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.systemRole").value("USER"));

        mvc.perform(get("/api/admin/overview").header("Authorization", "Bearer " + moderator.token))
                .andExpect(status().isUnauthorized());

        // Update system settings & verify public config without auth header
        mvc.perform(put("/api/admin/settings")
                        .header("Authorization", "Bearer " + superAdmin.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "defaultMaxClubs", 12,
                                "maintenanceMode", false,
                                "enableRegistration", true,
                                "enableDuprRating", false,
                                "globalAnnouncement", Map.of(
                                        "enabled", true,
                                        "message", "Bảo trì định kỳ Chủ nhật",
                                        "type", "warning"
                                )
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.defaultMaxClubs").value(12))
                .andExpect(jsonPath("$.enableDuprRating").value(false));

        mvc.perform(get("/api/public/system-config"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enableDuprRating").value(false))
                .andExpect(jsonPath("$.globalAnnouncement.enabled").value(true))
                .andExpect(jsonPath("$.globalAnnouncement.message").value("Bảo trì định kỳ Chủ nhật"));

        // Audit logs list & UTF-8 BOM CSV export
        mvc.perform(get("/api/admin/audit-logs?page=0&size=30")
                        .header("Authorization", "Bearer " + superAdmin.token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements", greaterThanOrEqualTo(5)));

        MvcResult csvRes = mvc.perform(get("/api/admin/audit-logs/export")
                        .header("Authorization", "Bearer " + superAdmin.token))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", containsString("pickleset-audit-logs.csv")))
                .andReturn();

        byte[] csvBytes = csvRes.getResponse().getContentAsByteArray();
        String csvText = new String(csvBytes, StandardCharsets.UTF_8);
        assertThat(csvText).startsWith("\uFEFFID,CreatedAt,ActorEmail");
        assertThat(csvText).contains("CLUB_DELETED");
        assertThat(csvText).contains("SETTING_UPDATED");
        assertThat(csvText).contains("UNAUTHORIZED_ADMIN_ACCESS");
    }

    @Test
    void enforcesLastActiveSuperAdminProtectionAndAdminWriteRateLimiter() throws Exception {
        // Ensure every other user in DB is non-SUPER_ADMIN so we test exact last-standing SUPER_ADMIN guard
        userRepository.findAll().forEach(u -> {
            if (u.getSystemRole() == Enums.SystemRole.SUPER_ADMIN) {
                u.setSystemRole(Enums.SystemRole.USER);
                userRepository.save(u);
            }
        });

        Account sa1 = registerAccount("last_sa1@pickleset.vn", "pass1234", "SA 1");
        Account sa2 = registerAccount("last_sa2@pickleset.vn", "pass1234", "SA 2");
        setRole(sa1.id, Enums.SystemRole.SUPER_ADMIN);
        setRole(sa2.id, Enums.SystemRole.SUPER_ADMIN);

        // With 2 active SUPER_ADMINs, sa1 can demote sa2 to MODERATOR
        mvc.perform(patch("/api/admin/users/" + sa2.id + "/role")
                        .header("Authorization", "Bearer " + sa1.token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("systemRole", "MODERATOR"))))
                .andExpect(status().isOk());

        // Now sa1 is the ONLY active SUPER_ADMIN -> sa2 (now MODERATOR, re-logged in) cannot suspend sa1!
        MvcResult sa2Login = mvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "email", sa2.email, "password", "pass1234"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        String sa2FreshToken = mapper.readTree(sa2Login.getResponse().getContentAsString()).get("token").asText();

        mvc.perform(patch("/api/admin/users/" + sa1.id + "/status")
                        .header("Authorization", "Bearer " + sa2FreshToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("status", "SUSPENDED", "reason", "Thử khóa SA cuối"))))
                .andExpect(status().isConflict());

        // Verify AdminRateLimiter blocks > 20 write requests/minute from a single admin actor with HTTP 429
        Account dummyTarget = registerAccount("rl_target@pickleset.vn", "pass1234", "RL Target");
        int lastStatus = 200;
        for (int i = 0; i < 22; i++) {
            lastStatus = mvc.perform(patch("/api/admin/users/" + dummyTarget.id + "/quota")
                            .header("Authorization", "Bearer " + sa1.token)
                            .header("X-Forwarded-For", "10.99.88.77")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(mapper.writeValueAsString(Map.of(
                                    "maxClubs", 10, "planTier", "FREE"
                            ))))
                    .andReturn()
                    .getResponse()
                    .getStatus();
            if (lastStatus == 429) {
                break;
            }
        }
        assertThat(lastStatus).isEqualTo(429);
    }

    private record Account(long id, String email, String token) {}

    private Account registerAccount(String email, String password, String displayName) throws Exception {
        MvcResult res = mvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", password,
                                "displayName", displayName
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode json = mapper.readTree(res.getResponse().getContentAsString());
        return new Account(json.get("userId").asLong(), email, json.get("token").asText());
    }

    private void setRole(long userId, Enums.SystemRole role) {
        User u = userRepository.findById(userId).orElseThrow();
        u.setSystemRole(role);
        userRepository.save(u);
    }
}
