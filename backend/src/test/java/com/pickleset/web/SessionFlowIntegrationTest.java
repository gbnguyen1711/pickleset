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
    void fullClubSessionFlowWithAuthBoundariesUndoSwapRetentionAndPublicView() throws Exception {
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

        // 3. Stranger cannot add player or delete host's club
        mvc.perform(post("/api/clubs/" + clubId + "/players")
                        .header("Authorization", "Bearer " + strangerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("name", "Hack", "recRating", 3.0))))
                .andExpect(status().isForbidden());

        mvc.perform(delete("/api/clubs/" + clubId)
                        .header("Authorization", "Bearer " + strangerToken))
                .andExpect(status().isForbidden());

        // 3b. Unauthenticated request returns 401 JSON
        mvc.perform(get("/api/clubs"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").isNotEmpty());

        // 4. Host adds 11 players to roster
        List<Long> playerIds = new ArrayList<>();
        double[] ratings = {2.4, 2.5, 2.75, 3.0, 3.1, 3.25, 3.3, 3.5, 3.6, 3.8, 4.0};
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

        // 4b. 1 court max 10 players enforced (11 players on 1 court -> 400 Bad Request)
        mvc.perform(post("/api/clubs/" + clubId + "/sessions")
                        .header("Authorization", "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "title", "Quá tải 1 sân",
                                "mode", "CLUB",
                                "courtRotationMode", "SHARED_POOL",
                                "durationMinutes", 60,
                                "courtNames", List.of("Sân 1"),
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
                                    "mode", "OPEN_PLAY",
                                    "courtRotationMode", "SHARED_POOL",
                                    "durationMinutes", 120,
                                    "maxPlayersPerCourt", 8,
                                    "balancedRatio", 70,
                                    "courtNames", List.of("Sân 1", "Sân 2"),
                                    "playerIds", eightPlayers
                            ))))
                    .andExpect(status().isOk())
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

        // 6. Generate schedule, swap player, complete, undo, complete + score, end session
        MvcResult genRes = mvc.perform(post("/api/sessions/" + latestSessionId + "/generate")
                        .header("Authorization", "Bearer " + hostToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.matches", hasSize(greaterThanOrEqualTo(4))))
                .andReturn();

        JsonNode matches = mapper.readTree(genRes.getResponse().getContentAsString()).get("matches");
        JsonNode firstMatch = matches.get(0);
        long firstMatchId = firstMatch.get("id").asLong();
        long outPid = firstMatch.get("teamAP1").get("id").asLong();

        // Add a genuine free bench player so quick swap does not double-book someone from Court 2
        MvcResult dropInRes = mvc.perform(post("/api/sessions/" + latestSessionId + "/participants")
                        .header("Authorization", "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "guestName", "Dự bị Sân",
                                "recRating", 3.10,
                                "ticketPaid", true
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode parts = mapper.readTree(dropInRes.getResponse().getContentAsString()).get("participants");
        long benchPid = -1L;
        for (JsonNode p : parts) {
            if ("Dự bị Sân".equals(p.get("name").asText())) {
                benchPid = p.get("playerId").asLong();
                break;
            }
        }
        assertThat(benchPid).isGreaterThan(0L);

        // Quick swap on playing match with free bench player
        mvc.perform(post("/api/sessions/" + latestSessionId + "/matches/" + firstMatchId + "/swap")
                        .header("Authorization", "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("outPlayerId", outPid, "inPlayerId", benchPid))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.matches[0].teamAP1.id").value(benchPid));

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

        // Complete again and update score
        mvc.perform(post("/api/sessions/" + latestSessionId + "/matches/" + firstMatchId + "/complete")
                        .header("Authorization", "Bearer " + hostToken))
                .andExpect(status().isOk());

        mvc.perform(patch("/api/sessions/" + latestSessionId + "/matches/" + firstMatchId + "/score")
                        .header("Authorization", "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("scoreA", 11, "scoreB", 6))))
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
                .andExpect(jsonPath("$.stats.completedMatches").value(1));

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
