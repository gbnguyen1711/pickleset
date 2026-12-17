package com.pickleset.security;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pickleset.domain.Enums;
import com.pickleset.domain.User;
import com.pickleset.repository.AdminAuditLogRepository;
import com.pickleset.repository.UserRepository;
import com.pickleset.service.admin.SystemSettingService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Integration tests verifying Stage 2 Defense-in-Depth security layers:
 * anti-mass-assignment, unauthorized /api/admin/** audit logging, instant suspension blocking,
 * dynamic maxClubs enforcement, registration toggle, and maintenance mode bypass for admins.
 */
@SpringBootTest
@AutoConfigureMockMvc
class Stage2SecurityIntegrationTest {

    @Autowired
    private MockMvc mvc;

    @Autowired
    private ObjectMapper mapper;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private AdminAuditLogRepository auditLogRepository;

    @Autowired
    private SystemSettingService systemSettingService;

    @AfterEach
    void restoreDefaultSettings() {
        systemSettingService.upsertSetting(SystemSettingService.KEY_MAINTENANCE_MODE, "false", null, null);
        systemSettingService.upsertSetting(SystemSettingService.KEY_ENABLE_REGISTRATION, "true", null, null);
        systemSettingService.upsertSetting(SystemSettingService.KEY_DEFAULT_MAX_CLUBS, "10", null, null);
    }

    @Test
    void preventsMassAssignmentLogsUnauthorizedAdminProbeAndEnforcesDynamicMaxClubs() throws Exception {
        // 1. Attempt mass assignment during registration -> ignored; defaults enforced
        MvcResult regRes = mvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "email", "stage2_user@pickleset.vn",
                                "password", "pass1234",
                                "displayName", "Người Chơi Thường",
                                "systemRole", "SUPER_ADMIN",
                                "maxClubs", 999,
                                "planTier", "ENTERPRISE"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.systemRole").value("USER"))
                .andExpect(jsonPath("$.maxClubs").value(10))
                .andExpect(jsonPath("$.planTier").value("FREE"))
                .andExpect(jsonPath("$.passwordHash").doesNotExist())
                .andReturn();

        JsonNode regJson = mapper.readTree(regRes.getResponse().getContentAsString());
        String userToken = regJson.get("token").asText();
        long userId = regJson.get("userId").asLong();

        User saved = userRepository.findById(userId).orElseThrow();
        assertThat(saved.getSystemRole()).isEqualTo(Enums.SystemRole.USER);
        assertThat(saved.getLastLoginAt()).isNotNull();

        // 2. Regular USER probing /api/admin/** gets 403 and triggers UNAUTHORIZED_ADMIN_ACCESS log
        mvc.perform(get("/api/admin/users")
                        .header("Authorization", "Bearer " + userToken))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").isNotEmpty());

        var logs = auditLogRepository.searchLogs("UNAUTHORIZED_ADMIN_ACCESS", "stage2_user@pickleset.vn", PageRequest.of(0, 10));
        assertThat(logs.getTotalElements()).isGreaterThanOrEqualTo(1);
        assertThat(logs.getContent().get(0).getTargetId()).isEqualTo("/api/admin/users");

        // 3. Lower user's maxClubs to 1 -> 1st club succeeds, 2nd club rejected with 409
        saved.setMaxClubs(1);
        userRepository.save(saved);

        mvc.perform(post("/api/clubs")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("name", "CLB Giới Hạn 1"))))
                .andExpect(status().isOk());

        mvc.perform(post("/api/clubs")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("name", "CLB Vượt Quá"))))
                .andExpect(status().isConflict());
    }

    @Test
    void blocksSuspendedUserImmediatelyAndEnforcesMaintenanceModeAndRegistrationFlag() throws Exception {
        // Register normal user and admin user
        MvcResult uRes = mvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "email", "suspend_me@pickleset.vn",
                                "password", "pass1234",
                                "displayName", "Sắp Khóa"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        String normalToken = mapper.readTree(uRes.getResponse().getContentAsString()).get("token").asText();

        MvcResult aRes = mvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "email", "superadmin_s2@pickleset.vn",
                                "password", "pass1234",
                                "displayName", "Quản Trị"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode aJson = mapper.readTree(aRes.getResponse().getContentAsString());
        String adminToken = aJson.get("token").asText();
        User adminUser = userRepository.findById(aJson.get("userId").asLong()).orElseThrow();
        adminUser.setSystemRole(Enums.SystemRole.SUPER_ADMIN);
        userRepository.save(adminUser);

        // 1. Enable maintenance_mode -> normal USER gets 503, SUPER_ADMIN still gets 200
        systemSettingService.upsertSetting(SystemSettingService.KEY_MAINTENANCE_MODE, "true", null, adminUser.getId());

        mvc.perform(get("/api/clubs").header("Authorization", "Bearer " + normalToken))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.maintenance").value(true));

        mvc.perform(get("/api/clubs").header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk());

        // Turn off maintenance mode
        systemSettingService.upsertSetting(SystemSettingService.KEY_MAINTENANCE_MODE, "false", null, adminUser.getId());

        // 2. Disable registration -> /api/auth/register returns 403
        systemSettingService.upsertSetting(SystemSettingService.KEY_ENABLE_REGISTRATION, "false", null, adminUser.getId());
        mvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "email", "blocked_reg@pickleset.vn",
                                "password", "pass1234",
                                "displayName", "Chặn Đăng Ký"
                        ))))
                .andExpect(status().isForbidden());

        // 3. Suspend normal user -> existing JWT immediately blocked with 403, and login also blocked with 403
        User target = userRepository.findByEmailIgnoreCase("suspend_me@pickleset.vn").orElseThrow();
        target.setStatus(Enums.UserStatus.SUSPENDED);
        target.setSuspendedReason("Vi phạm quy định");
        userRepository.save(target);

        mvc.perform(get("/api/clubs").header("Authorization", "Bearer " + normalToken))
                .andExpect(status().isForbidden());

        mvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "email", "suspend_me@pickleset.vn",
                                "password", "pass1234"
                        ))))
                .andExpect(status().isForbidden());
    }
}
