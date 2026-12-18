package com.pickleset.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
class SessionFlowIntegrationTest {

    @Autowired
    private MockMvc mvc;

    @Autowired
    private ObjectMapper mapper;

    @Test
    void fullSingleCourtClubSessionFlowWithBoundsInfiniteLoopUndoRetentionAndPublicView() throws Exception {
        // 1. Register host and stranger
        String hostToken = registerAndGetToken("host@pickleset.vn", "pass1234", "Chủ Tịch");
        String strangerToken = registerAndGetToken("stranger@pickleset.vn", "pass1234", "Khách");

        // 2. Host creates club
        MvcResult clubRes = mvc.perform(post("/api/clubs")
                        .header("Authorization", "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("name", "CLB Pickleball Thủ Đức"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.myRole").value("HOST"))
                .andReturn();
        long clubId = mapper.readTree(clubRes.getResponse().getContentAsString()).get("id").asLong();

        // 3. Stranger cannot add player or delete host's club; unauthenticated -> 401
        mvc.perform(post("/api/clubs/" + clubId + "/players")
                        .header("Authorization", "Bearer " + strangerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("name", "Hack", "recRating", 3.0))))
                .andExpect(status().isForbidden());

        mvc.perform(delete("/api/clubs/" + clubId)
                        .header("Authorization", "Bearer " + strangerToken))
                .andExpect(status().isForbidden());

        mvc.perform(get("/api/clubs"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").isNotEmpty());

        // 4. Host adds 11 players to roster
        List<Long> playerIds = new ArrayList<>();
        double[] ratings = {3.60, 3.45, 3.40, 3.10, 2.85, 2.55, 2.55, 2.55, 2.35, 2.10, 3.00};
        for (int i = 0; i < 11; i++) {
            Map<String, Object> body = Map.of("name", "VĐV " + (i + 1), "recRating", ratings[i]);
            MvcResult pRes = mvc.perform(post("/api/clubs/" + clubId + "/players")
                            .header("Authorization", "Bearer " + hostToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(mapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    .andReturn();
            playerIds.add(mapper.readTree(pRes.getResponse().getContentAsString()).get("id").asLong());
        }

        // 4b. Single-court min 4 / max 10 enforced (3 players -> 400, 11 players -> 400)
        mvc.perform(post("/api/clubs/" + clubId + "/sessions")
                        .header("Authorization", "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "title", "Thiếu người",
                                "durationMinutes", 60,
                                "playerIds", playerIds.subList(0, 3)
                        ))))
                .andExpect(status().isBadRequest());

        mvc.perform(post("/api/clubs/" + clubId + "/sessions")
                        .header("Authorization", "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "title", "Quá tải 1 sân",
                                "durationMinutes", 60,
                                "playerIds", playerIds
                        ))))
                .andExpect(status().isBadRequest());

        // 5. Create 11 sessions -> auto-prunes to keep only 10 most recent sessions
        long latestSessionId = 0;
        String publicCode = "";
        List<Long> eightPlayers = playerIds.subList(0, 8);
        for (int s = 1; s <= 11; s++) {
            MvcResult sRes = mvc.perform(post("/api/clubs/" + clubId + "/sessions")
                            .header("Authorization", "Bearer " + hostToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(mapper.writeValueAsString(Map.of(
                                    "title", "Buổi giao lưu #" + s,
                                    "durationMinutes", 180,
                                    "targetScore", 15,
                                    "courtName", "Sân 1",
                                    "playerIds", eightPlayers
                            ))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.courts", hasSize(1)))
                    .andReturn();
            JsonNode sj = mapper.readTree(sRes.getResponse().getContentAsString());
            latestSessionId = sj.get("session").get("id").asLong();
            publicCode = sj.get("session").get("publicCode").asText();
        }

        mvc.perform(get("/api/clubs/" + clubId + "/sessions")
                        .header("Authorization", "Bearer " + hostToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(10)))
                .andExpect(jsonPath("$[0].title").value("Buổi giao lưu #11"));

        // 6. Generate schedule -> 6-match Golden Cycle (1 PLAYING + 5 QUEUED)
        MvcResult genRes = mvc.perform(post("/api/sessions/" + latestSessionId + "/generate")
                        .header("Authorization", "Bearer " + hostToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.matches", hasSize(6)))
                .andReturn();

        JsonNode detail = mapper.readTree(genRes.getResponse().getContentAsString());
        long firstMatchId = detail.get("matches").get(0).get("id").asLong();

        // Complete without score -> Undo -> back to PLAYING
        mvc.perform(post("/api/sessions/" + latestSessionId + "/matches/" + firstMatchId + "/complete")
                        .header("Authorization", "Bearer " + hostToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.matches[0].status").value("COMPLETED"));

        mvc.perform(post("/api/sessions/" + latestSessionId + "/matches/" + firstMatchId + "/undo")
                        .header("Authorization", "Bearer " + hostToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.matches[0].status").value("PLAYING"))
                .andExpect(jsonPath("$.stats.completedMatches").value(0));

        // Infinite Loop Overtime test: complete 18 matches in a row (3 full cycles for 8 players!)
        // Queue must NEVER run dry and all 8 players must finish with equal match counts (9 each)!
        for (int i = 0; i < 18; i++) {
            JsonNode playingMatch = null;
            for (JsonNode m : detail.get("matches")) {
                if ("PLAYING".equals(m.get("status").asText())) {
                    playingMatch = m;
                    break;
                }
            }
            assertThat(playingMatch).as("Court must always have a PLAYING match at step " + i).isNotNull();
            long mid = playingMatch.get("id").asLong();
            MvcResult res = mvc.perform(post("/api/sessions/" + latestSessionId + "/matches/" + mid + "/complete")
                            .header("Authorization", "Bearer " + hostToken))
                    .andExpect(status().isOk())
                    .andReturn();
            detail = mapper.readTree(res.getResponse().getContentAsString());
        }

        // After 18 completed matches (3 full 6-match cycles), every one of the 8 players played exactly 9!
        for (JsonNode p : detail.get("participants")) {
            assertThat(p.get("matchesPlayed").asInt()).isEqualTo(9);
        }

        // Update score on first match
        mvc.perform(patch("/api/sessions/" + latestSessionId + "/matches/" + firstMatchId + "/score")
                        .header("Authorization", "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("scoreA", 15, "scoreB", 11))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.stats.scoredMatches").value(1));

        // End session
        mvc.perform(post("/api/sessions/" + latestSessionId + "/end")
                        .header("Authorization", "Bearer " + hostToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.status").value("ENDED"));

        // Public link works without Authorization header
        mvc.perform(get("/api/public/sessions/" + publicCode))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.status").value("ENDED"))
                .andExpect(jsonPath("$.stats.completedMatches").value(18));

        // 7. Password change invalidates old JWT and returns fresh JWT
        MvcResult pwRes = mvc.perform(put("/api/auth/password")
                        .header("Authorization", "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "currentPassword", "pass1234",
                                "newPassword", "newpass5678"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        String refreshedToken = mapper.readTree(pwRes.getResponse().getContentAsString()).get("token").asText();

        mvc.perform(get("/api/clubs").header("Authorization", "Bearer " + hostToken))
                .andExpect(status().isUnauthorized());

        mvc.perform(get("/api/clubs").header("Authorization", "Bearer " + refreshedToken))
                .andExpect(status().isOk());

        // 8. Reset session and delete club cleanly without FK errors
        mvc.perform(post("/api/sessions/" + latestSessionId + "/reset")
                        .header("Authorization", "Bearer " + refreshedToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.status").value("DRAFT"))
                .andExpect(jsonPath("$.matches", hasSize(0)));

        mvc.perform(delete("/api/clubs/" + clubId)
                        .header("Authorization", "Bearer " + refreshedToken))
                .andExpect(status().isNoContent());
    }

    private String registerAndGetToken(String email, String password, String displayName) throws Exception {
        MvcResult res = mvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", password,
                                "displayName", displayName))))
                .andExpect(status().isOk())
                .andReturn();
        return mapper.readTree(res.getResponse().getContentAsString()).get("token").asText();
    }
}
