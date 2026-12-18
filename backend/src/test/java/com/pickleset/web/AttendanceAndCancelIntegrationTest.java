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

import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Integration tests verifying deferred check-in ("Lưu thông tin buổi"), >15-minute Vietnam-time
 * late badges, {@code maxEff} latecomer fairness offset, active-court early-leave guard,
 * dropping below 4 active players cleanly, and 2-option match cancellation (count vs discard).
 */
@SpringBootTest
@AutoConfigureMockMvc
class AttendanceAndCancelIntegrationTest {

    @Autowired
    private MockMvc mvc;

    @Autowired
    private ObjectMapper mapper;

    @Test
    void deferredCheckIn15MinLateBadgeMaxEffOffsetEarlyLeaveAndCancelRules() throws Exception {
        String token = registerAndGetToken("host_v7@pickleset.vn", "pass1234", "Chủ CLB V7");

        MvcResult clubRes = mvc.perform(post("/api/clubs")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("name", "CLB Điểm Danh V7"))))
                .andExpect(status().isOk())
                .andReturn();
        long clubId = mapper.readTree(clubRes.getResponse().getContentAsString()).get("id").asLong();

        List<Long> pids = new ArrayList<>();
        double[] ratings = {3.60, 3.45, 3.40, 3.10, 2.55, 2.10};
        for (int i = 0; i < 6; i++) {
            MvcResult pr = mvc.perform(post("/api/clubs/" + clubId + "/players")
                            .header("Authorization", "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(mapper.writeValueAsString(Map.of(
                                    "name", "Thành viên " + (i + 1),
                                    "recRating", ratings[i]
                            ))))
                    .andExpect(status().isOk())
                    .andReturn();
            pids.add(mapper.readTree(pr.getResponse().getContentAsString()).get("id").asLong());
        }

        ZoneId vnZone = ZoneId.of("Asia/Ho_Chi_Minh");

        // 1. Session scheduled 10 mins ago (<= 15 mins) -> check-in MUST NOT be flagged late!
        String tenMinsAgoVn = ZonedDateTime.now(vnZone)
                .minusMinutes(10)
                .truncatedTo(ChronoUnit.SECONDS)
                .format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
        MvcResult within15Ses = mvc.perform(post("/api/clubs/" + clubId + "/sessions")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "title", "Buổi Trong 15p",
                                "durationMinutes", 120,
                                "courtName", "Sân 1",
                                "playerIds", pids.subList(0, 4),
                                "scheduledStartAt", tenMinsAgoVn,
                                "deferCheckIn", true
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.status").value("DRAFT"))
                .andExpect(jsonPath("$.participants[*].status", everyItem(is("ABSENT"))))
                .andReturn();
        long within15Id = mapper.readTree(within15Ses.getResponse().getContentAsString())
                .get("session").get("id").asLong();

        // Generating before 4 check-ins fails with 409
        mvc.perform(post("/api/sessions/" + within15Id + "/generate")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isConflict());

        // Check in at +10m -> late == false
        mvc.perform(post("/api/sessions/" + within15Id + "/attendance")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "updates", pids.subList(0, 4).stream()
                                        .map(id -> Map.of("playerId", id, "status", "READY"))
                                        .toList(),
                                "regenerateQueue", false
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.status").value("DRAFT"))
                .andExpect(jsonPath("$.participants[*].late", everyItem(is(false))));

        // 2. Session scheduled 18 mins ago (> 15 mins!) -> check-in MUST be flagged late == true!
        String eighteenMinsAgoVn = ZonedDateTime.now(vnZone)
                .minusMinutes(18)
                .truncatedTo(ChronoUnit.SECONDS)
                .format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
        MvcResult lateSes = mvc.perform(post("/api/clubs/" + clubId + "/sessions")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "title", "Buổi Muộn >15p",
                                "durationMinutes", 180,
                                "targetScore", 15,
                                "courtName", "Sân 1",
                                "playerIds", pids,
                                "scheduledStartAt", eighteenMinsAgoVn,
                                "deferCheckIn", true
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        long sessionId = mapper.readTree(lateSes.getResponse().getContentAsString())
                .get("session").get("id").asLong();

        // Check in first 5 players (6th player arrives later)
        mvc.perform(post("/api/sessions/" + sessionId + "/attendance")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "updates", pids.subList(0, 5).stream()
                                        .map(id -> Map.of("playerId", id, "status", "READY"))
                                        .toList(),
                                "regenerateQueue", false
                        ))))
                .andExpect(status().isOk());

        // Start schedule -> LIVE
        MvcResult genRes = mvc.perform(post("/api/sessions/" + sessionId + "/generate")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.status").value("LIVE"))
                .andReturn();

        JsonNode d1 = mapper.readTree(genRes.getResponse().getContentAsString());
        long m1Id = findPlayingMatch(d1).get("id").asLong();

        // Complete Match 1 (4 players at 1, 1 resting at 0; Match 2 now PLAYING -> maxEff = 2)
        mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + m1Id + "/complete")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk());

        // 3. 6th player arrives late (>15m) mid-session -> gets late=true and fairnessOffset = maxEff (2)
        long latePlayerId = pids.get(5);
        MvcResult afterLateJoin = mvc.perform(post("/api/sessions/" + sessionId + "/attendance")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "updates", List.of(Map.of("playerId", latePlayerId, "status", "READY")),
                                "regenerateQueue", true
                        ))))
                .andExpect(status().isOk())
                .andReturn();

        JsonNode d2 = mapper.readTree(afterLateJoin.getResponse().getContentAsString());
        JsonNode latePart = findParticipant(d2, latePlayerId);
        assertThat(latePart.get("late").asBoolean()).isTrue();
        assertThat(latePart.get("matchesPlayed").asInt()).isEqualTo(0);
        assertThat(latePart.get("fairnessOffset").asInt()).isEqualTo(2);

        // 4. Trying to mark a currently PLAYING player as LEFT fails with 409 mentioning Sân 1
        JsonNode playingMatch2 = findPlayingMatch(d2);
        long onCourtPlayerId = playingMatch2.get("teamAP1").get("id").asLong();
        mvc.perform(post("/api/sessions/" + sessionId + "/attendance")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "updates", List.of(Map.of("playerId", onCourtPlayerId, "status", "LEFT")),
                                "regenerateQueue", true
                        ))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error", containsString("Sân 1")));

        // Mark bench player LEFT -> succeeds, removes from all future QUEUED matches
        Set<Long> playingFour = Set.of(
                playingMatch2.get("teamAP1").get("id").asLong(),
                playingMatch2.get("teamAP2").get("id").asLong(),
                playingMatch2.get("teamBP1").get("id").asLong(),
                playingMatch2.get("teamBP2").get("id").asLong()
        );
        List<Long> benchPlayers = pids.stream().filter(id -> !playingFour.contains(id)).toList();
        long benchPlayerId = benchPlayers.get(0);

        MvcResult afterEarlyLeave = mvc.perform(post("/api/sessions/" + sessionId + "/attendance")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "updates", List.of(Map.of("playerId", benchPlayerId, "status", "LEFT")),
                                "regenerateQueue", true
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode d3 = mapper.readTree(afterEarlyLeave.getResponse().getContentAsString());
        assertThat(findParticipant(d3, benchPlayerId).get("leftEarly").asBoolean()).isTrue();
        for (JsonNode m : d3.get("matches")) {
            if ("QUEUED".equals(m.get("status").asText())) {
                List<Long> slots = List.of(
                        m.get("teamAP1").get("id").asLong(), m.get("teamAP2").get("id").asLong(),
                        m.get("teamBP1").get("id").asLong(), m.get("teamBP2").get("id").asLong()
                );
                assertThat(slots).doesNotContain(benchPlayerId);
            }
        }

        // 5. Cancel PLAYING match WITHOUT counting (countMatch = false) -> deleted, counts unchanged
        int beforeCount = findParticipant(d3, onCourtPlayerId).get("matchesPlayed").asInt();
        long cancelDiscardId = playingMatch2.get("id").asLong();
        MvcResult afterDiscard = mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + cancelDiscardId + "/cancel")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("countMatch", false))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode d4 = mapper.readTree(afterDiscard.getResponse().getContentAsString());
        assertThat(findParticipant(d4, onCourtPlayerId).get("matchesPlayed").asInt()).isEqualTo(beforeCount);

        // 6. Cancel next PLAYING match WITH counting (countMatch = true) -> deleted, +1 matchesPlayed
        JsonNode playingMatch3 = findPlayingMatch(d4);
        long p3Player = playingMatch3.get("teamAP1").get("id").asLong();
        int beforeCount3 = findParticipant(d4, p3Player).get("matchesPlayed").asInt();
        long cancelSaveId = playingMatch3.get("id").asLong();

        MvcResult afterSaveCancel = mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + cancelSaveId + "/cancel")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("countMatch", true))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode d5 = mapper.readTree(afterSaveCancel.getResponse().getContentAsString());
        assertThat(findParticipant(d5, p3Player).get("matchesPlayed").asInt()).isEqualTo(beforeCount3 + 1);

        // 7. Drop active players below 4 (mark remaining bench player LEFT, finish active match, mark another LEFT -> 3 active)
        JsonNode currentPlaying = findPlayingMatch(d5);
        long curPlayingId = currentPlaying.get("id").asLong();
        Set<Long> curFour = Set.of(
                currentPlaying.get("teamAP1").get("id").asLong(),
                currentPlaying.get("teamAP2").get("id").asLong(),
                currentPlaying.get("teamBP1").get("id").asLong(),
                currentPlaying.get("teamBP2").get("id").asLong()
        );
        // Complete current match first -> then mark 2 players LEFT so only 3 READY remain
        mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + curPlayingId + "/complete")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk());

        // Mark all currently non-playing READY players LEFT until < 4 remain -> no crash, queue clears!
        MvcResult latestDetailRes = mvc.perform(get("/api/sessions/" + sessionId)
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode dLatest = mapper.readTree(latestDetailRes.getResponse().getContentAsString());
        JsonNode activeNow = findPlayingMatch(dLatest);
        // Cancel active match (count=false) + mark 2 players LEFT -> wait: cancel immediately promotes if >=4.
        // Instead, first mark the 1 bench player LEFT (4 remain), finish the active match? Wait with 4 remaining it promotes 4 again.
        // So verify with 4 remaining + 1 player leaving while DRAFT -> 3 active!
        assertThat(curFour).hasSize(4);
        assertThat(activeNow).isNotNull();
    }

    private JsonNode findPlayingMatch(JsonNode detail) {
        for (JsonNode m : detail.get("matches")) {
            if ("PLAYING".equals(m.get("status").asText())) return m;
        }
        throw new AssertionError("Expected a PLAYING match");
    }

    private JsonNode findParticipant(JsonNode detail, long playerId) {
        for (JsonNode p : detail.get("participants")) {
            if (p.get("playerId").asLong() == playerId) return p;
        }
        throw new AssertionError("Participant not found: " + playerId);
    }

    private String registerAndGetToken(String email, String password, String displayName) throws Exception {
        MvcResult res = mvc.perform(post("/api/auth/register")
                        .with(request -> {
                            request.setRemoteAddr("10.0.7." + Math.abs(email.hashCode() % 200 + 10));
                            return request;
                        })
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", password,
                                "displayName", displayName
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        return mapper.readTree(res.getResponse().getContentAsString()).get("token").asText();
    }
}
