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

import java.time.Instant;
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
 * Integration tests verifying deferred check-in ("Lưu thông tin buổi"), >20-minute late badges,
 * no-catch-up fairnessOffset for mid-session latecomers, active-court early-leave blocking,
 * bench early-leave queue regeneration, and match cancellation (with and without counting match).
 */
@SpringBootTest
@AutoConfigureMockMvc
class AttendanceAndCancelIntegrationTest {

    @Autowired
    private MockMvc mvc;

    @Autowired
    private ObjectMapper mapper;

    @Test
    void deferredCheckInLateBadgeNoCatchUpEarlyLeaveGuardAndCancelMatchRules() throws Exception {
        String token = registerAndGetToken("host_v4@pickleset.vn", "pass1234", "Chủ CLB V4");

        // 1. Create club and 6 players
        MvcResult clubRes = mvc.perform(post("/api/clubs")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("name", "CLB Điểm Danh V4"))))
                .andExpect(status().isOk())
                .andReturn();
        long clubId = mapper.readTree(clubRes.getResponse().getContentAsString()).get("id").asLong();

        List<Long> pids = new ArrayList<>();
        double[] ratings = {3.0, 3.1, 3.2, 3.3, 3.4, 3.5};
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

        // 2. Create session A scheduled in the future using explicit Vietnam +07:00 offset
        //    -> early check-in must be late == false AND session stays DRAFT until POST /generate
        ZoneId vnZone = ZoneId.of("Asia/Ho_Chi_Minh");
        String futureVnStart = ZonedDateTime.now(vnZone)
                .plusMinutes(45)
                .truncatedTo(ChronoUnit.SECONDS)
                .format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
        MvcResult onTimeSes = mvc.perform(post("/api/clubs/" + clubId + "/sessions")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "title", "Buổi Đúng Giờ",
                                "mode", "CLUB",
                                "courtRotationMode", "SHARED_POOL",
                                "durationMinutes", 90,
                                "courtNames", List.of("Sân 1"),
                                "playerIds", pids.subList(0, 4),
                                "scheduledStartAt", futureVnStart,
                                "deferCheckIn", true
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.status").value("DRAFT"))
                .andExpect(jsonPath("$.participants[*].status", everyItem(is("ABSENT"))))
                .andReturn();
        long onTimeSessionId = mapper.readTree(onTimeSes.getResponse().getContentAsString())
                .get("session").get("id").asLong();

        // Generating before 4 check-ins fails cleanly with 409
        mvc.perform(post("/api/sessions/" + onTimeSessionId + "/generate")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isConflict());

        // Check in 4 players before Vietnam scheduled time -> late must be false & status remains DRAFT
        mvc.perform(post("/api/sessions/" + onTimeSessionId + "/attendance")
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

        // 3. Create session B (scheduled 25 mins ago in Vietnam +07:00 -> check-ins now are > 20 mins late!)
        String twentyFiveMinsAgoVn = ZonedDateTime.now(vnZone)
                .minusMinutes(25)
                .truncatedTo(ChronoUnit.SECONDS)
                .format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
        MvcResult lateSes = mvc.perform(post("/api/clubs/" + clubId + "/sessions")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "title", "Buổi Muộn & Hủy Trận",
                                "mode", "CLUB",
                                "courtRotationMode", "SHARED_POOL",
                                "durationMinutes", 120,
                                "courtNames", List.of("Sân 1"),
                                "playerIds", pids,
                                "scheduledStartAt", twentyFiveMinsAgoVn,
                                "deferCheckIn", true
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.status").value("DRAFT"))
                .andReturn();
        long sessionId = mapper.readTree(lateSes.getResponse().getContentAsString())
                .get("session").get("id").asLong();

        // Check in first 5 players (6th player pids[5] has not arrived yet)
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

        // Start schedule -> LIVE!
        MvcResult genRes = mvc.perform(post("/api/sessions/" + sessionId + "/generate")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.status").value("LIVE"))
                .andReturn();

        JsonNode detail1 = mapper.readTree(genRes.getResponse().getContentAsString());
        JsonNode playingMatch1 = findPlayingMatch(detail1);
        long m1Id = playingMatch1.get("id").asLong();

        // Complete match 1 so players accumulate played matches
        MvcResult afterComplete = mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + m1Id + "/complete")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode detail2 = mapper.readTree(afterComplete.getResponse().getContentAsString());

        // 4. Now 6th player (pids.get(5)) arrives late mid-session! Check in + regenerateQueue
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

        JsonNode detail3 = mapper.readTree(afterLateJoin.getResponse().getContentAsString());
        JsonNode lateParticipant = findParticipant(detail3, latePlayerId);
        assertThat(lateParticipant.get("late").asBoolean()).isTrue();
        // Actual matchesPlayed stays 0, while fairnessOffset > 0 prevents unfair catch-up!
        assertThat(lateParticipant.get("matchesPlayed").asInt()).isEqualTo(0);
        assertThat(lateParticipant.get("fairnessOffset").asInt()).isGreaterThanOrEqualTo(1);

        // 5. Attempt to mark a currently PLAYING player as LEFT -> MUST fail with 409 mentioning Sân 1
        JsonNode playingMatch2 = findPlayingMatch(detail3);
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

        // Mark a bench READY player as LEFT -> succeeds, sets leftEarly = true, removes from future QUEUED matches
        Set<Long> playingFour = Set.of(
                playingMatch2.get("teamAP1").get("id").asLong(),
                playingMatch2.get("teamAP2").get("id").asLong(),
                playingMatch2.get("teamBP1").get("id").asLong(),
                playingMatch2.get("teamBP2").get("id").asLong()
        );
        long benchPlayerId = pids.stream().filter(id -> !playingFour.contains(id)).findFirst().orElseThrow();

        MvcResult afterEarlyLeave = mvc.perform(post("/api/sessions/" + sessionId + "/attendance")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "updates", List.of(Map.of("playerId", benchPlayerId, "status", "LEFT")),
                                "regenerateQueue", true
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode detail4 = mapper.readTree(afterEarlyLeave.getResponse().getContentAsString());
        JsonNode leftPart = findParticipant(detail4, benchPlayerId);
        assertThat(leftPart.get("leftEarly").asBoolean()).isTrue();
        assertThat(leftPart.get("checkedOutAt").isNull()).isFalse();
        for (JsonNode m : detail4.get("matches")) {
            if ("QUEUED".equals(m.get("status").asText())) {
                List<Long> slots = List.of(
                        m.get("teamAP1").get("id").asLong(),
                        m.get("teamAP2").get("id").asLong(),
                        m.get("teamBP1").get("id").asLong(),
                        m.get("teamBP2").get("id").asLong()
                );
                assertThat(slots).doesNotContain(benchPlayerId);
            }
        }

        // 6. Cancel PLAYING match WITHOUT counting (countMatch = false) -> deleted permanently, counts unchanged
        int beforeCount = findParticipant(detail4, onCourtPlayerId).get("matchesPlayed").asInt();
        long cancelDiscardId = playingMatch2.get("id").asLong();
        MvcResult afterCancelDiscard = mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + cancelDiscardId + "/cancel")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("countMatch", false))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode detail5 = mapper.readTree(afterCancelDiscard.getResponse().getContentAsString());
        assertThat(findParticipant(detail5, onCourtPlayerId).get("matchesPlayed").asInt()).isEqualTo(beforeCount);
        for (JsonNode m : detail5.get("matches")) {
            assertThat(m.get("id").asLong()).isNotEqualTo(cancelDiscardId);
        }

        // 7. Cancel next PLAYING match WITH counting (countMatch = true) -> deleted permanently, +1 matchesPlayed
        JsonNode playingMatch3 = findPlayingMatch(detail5);
        long p3Player = playingMatch3.get("teamAP1").get("id").asLong();
        int beforeCount3 = findParticipant(detail5, p3Player).get("matchesPlayed").asInt();
        long cancelSaveId = playingMatch3.get("id").asLong();

        MvcResult afterCancelCount = mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + cancelSaveId + "/cancel")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("countMatch", true))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode detail6 = mapper.readTree(afterCancelCount.getResponse().getContentAsString());
        assertThat(findParticipant(detail6, p3Player).get("matchesPlayed").asInt()).isEqualTo(beforeCount3 + 1);
        for (JsonNode m : detail6.get("matches")) {
            assertThat(m.get("id").asLong()).isNotEqualTo(cancelSaveId);
        }
    }

    @Test
    void preventDoubleBookingAcrossCourtsOnUndoAndSwap() throws Exception {
        String token = registerAndGetToken("host_2courts@pickleset.vn", "pass1234", "Chủ CLB 2 Sân");

        MvcResult clubRes = mvc.perform(post("/api/clubs")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("name", "CLB 2 Sân"))))
                .andExpect(status().isOk())
                .andReturn();
        long clubId = mapper.readTree(clubRes.getResponse().getContentAsString()).get("id").asLong();

        List<Long> pids = new ArrayList<>();
        for (int i = 0; i < 10; i++) {
            MvcResult pr = mvc.perform(post("/api/clubs/" + clubId + "/players")
                            .header("Authorization", "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(mapper.writeValueAsString(Map.of(
                                    "name", i == 0 ? "Bảo" : "VĐV " + (i + 1),
                                    "recRating", 3.0 + (i % 4) * 0.1
                            ))))
                    .andExpect(status().isOk())
                    .andReturn();
            pids.add(mapper.readTree(pr.getResponse().getContentAsString()).get("id").asLong());
        }

        // Create 2-court session with 10 players and generate schedule
        MvcResult sesRes = mvc.perform(post("/api/clubs/" + clubId + "/sessions")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "title", "Buổi 2 Sân",
                                "mode", "CLUB",
                                "courtRotationMode", "SHARED_POOL",
                                "durationMinutes", 120,
                                "courtNames", List.of("Sân 1", "Sân 2"),
                                "playerIds", pids
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        long sessionId = mapper.readTree(sesRes.getResponse().getContentAsString())
                .get("session").get("id").asLong();

        MvcResult genRes = mvc.perform(post("/api/sessions/" + sessionId + "/generate")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode d1 = mapper.readTree(genRes.getResponse().getContentAsString());

        List<JsonNode> playingMatches = new ArrayList<>();
        for (JsonNode m : d1.get("matches")) {
            if ("PLAYING".equals(m.get("status").asText())) playingMatches.add(m);
        }
        assertThat(playingMatches).hasSize(2);
        JsonNode court1Match = playingMatches.get(0);
        JsonNode court2Match = playingMatches.get(1);
        long c1MatchId = court1Match.get("id").asLong();
        long c2MatchId = court2Match.get("id").asLong();

        // Guard 1: swapping a player who is currently PLAYING on Court 1 into Court 2 must fail with 409
        long c1Player = court1Match.get("teamAP1").get("id").asLong();
        long c2OutPlayer = court2Match.get("teamAP1").get("id").asLong();
        mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + c2MatchId + "/swap")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "outPlayerId", c2OutPlayer,
                                "inPlayerId", c1Player
                        ))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error", containsString("đang đánh ở")));

        // Complete Court 1 match -> find one of its 4 players who is now resting (not in any PLAYING match)
        MvcResult afterC1Done = mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + c1MatchId + "/complete")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode d2 = mapper.readTree(afterC1Done.getResponse().getContentAsString());

        Set<Long> currentlyPlayingIds = new HashSet<>();
        for (JsonNode m : d2.get("matches")) {
            if ("PLAYING".equals(m.get("status").asText())) {
                currentlyPlayingIds.add(m.get("teamAP1").get("id").asLong());
                currentlyPlayingIds.add(m.get("teamAP2").get("id").asLong());
                currentlyPlayingIds.add(m.get("teamBP1").get("id").asLong());
                currentlyPlayingIds.add(m.get("teamBP2").get("id").asLong());
            }
        }
        List<Long> c1Four = List.of(
                court1Match.get("teamAP1").get("id").asLong(),
                court1Match.get("teamAP2").get("id").asLong(),
                court1Match.get("teamBP1").get("id").asLong(),
                court1Match.get("teamBP2").get("id").asLong()
        );
        Long restingFromC1 = c1Four.stream()
                .filter(id -> !currentlyPlayingIds.contains(id))
                .findFirst()
                .orElseThrow();

        // Swap that resting player (e.g. Bảo) into Court 2's PLAYING match -> succeeds!
        mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + c2MatchId + "/swap")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "outPlayerId", c2OutPlayer,
                                "inPlayerId", restingFromC1
                        ))))
                .andExpect(status().isOk());

        // Guard 2 (exact bug repro): trying to undo Court 1's completed match while that player is PLAYING on Court 2 MUST fail with 409!
        mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + c1MatchId + "/undo")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error", containsString("đang đánh ở")));
    }

    @Test
    void dynamicCourtOpenCloseAfterMatchAnd15PointFormat() throws Exception {
        String token = registerAndGetToken("host_v5@pickleset.vn", "pass1234", "Chủ CLB Sân Động");

        MvcResult clubRes = mvc.perform(post("/api/clubs")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("name", "CLB 11 Người"))))
                .andExpect(status().isOk())
                .andReturn();
        long clubId = mapper.readTree(clubRes.getResponse().getContentAsString()).get("id").asLong();

        // 1. Create 11 players (exceeds 1-court cap of 10, fits 2-court cap of 20 even while Sân 2 starts closed)
        List<Long> pids = new ArrayList<>();
        for (int i = 0; i < 11; i++) {
            MvcResult pr = mvc.perform(post("/api/clubs/" + clubId + "/players")
                            .header("Authorization", "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(mapper.writeValueAsString(Map.of(
                                    "name", "VĐV " + (i + 1),
                                    "recRating", 2.8 + (i % 5) * 0.2
                            ))))
                    .andExpect(status().isOk())
                    .andReturn();
            pids.add(mapper.readTree(pr.getResponse().getContentAsString()).get("id").asLong());
        }

        // 2. Create 240m session with targetScore=15 (~22m incl water breaks), Sân 1 OPEN, Sân 2 CLOSED initially
        Map<String, Object> createBody = new LinkedHashMap<>();
        createBody.put("title", "Sáng 7h30-11h30 (8h-10h thêm Sân 2)");
        createBody.put("mode", "CLUB");
        createBody.put("courtRotationMode", "SHARED_POOL");
        createBody.put("durationMinutes", 240);
        createBody.put("courtNames", List.of("Sân 1", "Sân 2"));
        createBody.put("playerIds", pids);
        createBody.put("deferCheckIn", true);
        createBody.put("targetScore", 15);
        createBody.put("courtInitialActive", List.of(true, false));

        MvcResult sesRes = mvc.perform(post("/api/clubs/" + clubId + "/sessions")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(createBody)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.targetScore").value(15))
                .andExpect(jsonPath("$.session.minutesPerMatch").value(22))
                .andExpect(jsonPath("$.courts[0].active").value(true))
                .andExpect(jsonPath("$.courts[1].active").value(false))
                .andExpect(jsonPath("$.participants", hasSize(11)))
                .andReturn();

        JsonNode created = mapper.readTree(sesRes.getResponse().getContentAsString());
        long sessionId = created.get("session").get("id").asLong();
        long c1Id = created.get("courts").get(0).get("id").asLong();
        long c2Id = created.get("courts").get(1).get("id").asLong();

        // Check in all 11 players & generate -> ONLY Sân 1 should have PLAYING and QUEUED matches
        mvc.perform(post("/api/sessions/" + sessionId + "/attendance")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of(
                                "updates", pids.stream().map(id -> Map.of("playerId", id, "status", "READY")).toList(),
                                "regenerateQueue", false
                        ))))
                .andExpect(status().isOk());

        MvcResult genRes = mvc.perform(post("/api/sessions/" + sessionId + "/generate")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.status").value("LIVE"))
                .andReturn();
        JsonNode d1 = mapper.readTree(genRes.getResponse().getContentAsString());

        long c1PlayingCount = 0;
        long c2AnyMatches = 0;
        long firstC1MatchId = -1;
        for (JsonNode m : d1.get("matches")) {
            long cid = m.get("courtId").asLong();
            if (cid == c1Id && "PLAYING".equals(m.get("status").asText())) {
                c1PlayingCount++;
                firstC1MatchId = m.get("id").asLong();
            }
            if (cid == c2Id) c2AnyMatches++;
        }
        assertThat(c1PlayingCount).isEqualTo(1);
        assertThat(c2AnyMatches).isEqualTo(0);

        // 3. Complete 1 match on Sân 1 (7 players now resting, 4 playing Match 2 on Sân 1)
        mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + firstC1MatchId + "/complete")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("scoreA", 15, "scoreB", 11))))
                .andExpect(status().isOk());

        // 4. At 08:00: OPEN Sân 2 -> Sân 2 gets an immediate PLAYING match with 4 non-overlapping players!
        MvcResult openedC2 = mvc.perform(patch("/api/sessions/" + sessionId + "/courts/" + c2Id)
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("action", "OPEN"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.courts[1].active").value(true))
                .andReturn();
        JsonNode d2 = mapper.readTree(openedC2.getResponse().getContentAsString());

        JsonNode c1Now = null;
        JsonNode c2Now = null;
        for (JsonNode m : d2.get("matches")) {
            if ("PLAYING".equals(m.get("status").asText())) {
                if (m.get("courtId").asLong() == c1Id) c1Now = m;
                if (m.get("courtId").asLong() == c2Id) c2Now = m;
            }
        }
        assertThat(c1Now).isNotNull();
        assertThat(c2Now).isNotNull();
        Set<Long> c1Four = Set.of(
                c1Now.get("teamAP1").get("id").asLong(), c1Now.get("teamAP2").get("id").asLong(),
                c1Now.get("teamBP1").get("id").asLong(), c1Now.get("teamBP2").get("id").asLong()
        );
        Set<Long> c2Four = Set.of(
                c2Now.get("teamAP1").get("id").asLong(), c2Now.get("teamAP2").get("id").asLong(),
                c2Now.get("teamBP1").get("id").asLong(), c2Now.get("teamBP2").get("id").asLong()
        );
        assertThat(c1Four).doesNotContainAnyElementsOf(c2Four);

        // 5. Trying CLOSE_NOW on Sân 2 while PLAYING fails with 409
        mvc.perform(patch("/api/sessions/" + sessionId + "/courts/" + c2Id)
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("action", "CLOSE_NOW"))))
                .andExpect(status().isConflict());

        // 6. Schedule CLOSE_AFTER_MATCH on Sân 2 -> closingAfterMatch=true, queue cleared from Sân 2
        MvcResult pendingClose = mvc.perform(patch("/api/sessions/" + sessionId + "/courts/" + c2Id)
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("action", "CLOSE_AFTER_MATCH"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.courts[1].active").value(true))
                .andExpect(jsonPath("$.courts[1].closingAfterMatch").value(true))
                .andReturn();
        JsonNode d3 = mapper.readTree(pendingClose.getResponse().getContentAsString());
        for (JsonNode m : d3.get("matches")) {
            if (m.get("courtId").asLong() == c2Id) {
                assertThat(m.get("status").asText()).isNotEqualTo("QUEUED");
            }
        }

        // Cannot close the last remaining active court (Sân 1)
        mvc.perform(patch("/api/sessions/" + sessionId + "/courts/" + c1Id)
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("action", "CLOSE_AFTER_MATCH"))))
                .andExpect(status().isConflict());

        // 7. Complete Sân 2's final match -> Sân 2 auto-closes and returns all 4 players to Sân 1 rotation!
        long c2MatchId = c2Now.get("id").asLong();
        MvcResult afterC2Final = mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + c2MatchId + "/complete")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("scoreA", 15, "scoreB", 12))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.courts[1].active").value(false))
                .andExpect(jsonPath("$.courts[1].closingAfterMatch").value(false))
                .andReturn();
        JsonNode d4 = mapper.readTree(afterC2Final.getResponse().getContentAsString());
        for (JsonNode m : d4.get("matches")) {
            if (m.get("courtId").asLong() == c2Id) {
                assertThat(m.get("status").asText()).isEqualTo("COMPLETED");
            }
        }
        for (Long pid : c2Four) {
            assertThat(findParticipant(d4, pid).get("status").asText()).isEqualTo("READY");
        }

        // 8. Add a 3rd court mid-session -> immediately starts a match with idle players
        MvcResult addedC3 = mvc.perform(post("/api/sessions/" + sessionId + "/courts")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("name", "Sân 3"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.courts", hasSize(3)))
                .andExpect(jsonPath("$.courts[2].name").value("Sân 3"))
                .andExpect(jsonPath("$.courts[2].active").value(true))
                .andReturn();
        JsonNode d5 = mapper.readTree(addedC3.getResponse().getContentAsString());
        long c3Id = d5.get("courts").get(2).get("id").asLong();
        boolean c3HasPlaying = false;
        for (JsonNode m : d5.get("matches")) {
            if (m.get("courtId").asLong() == c3Id && "PLAYING".equals(m.get("status").asText())) {
                c3HasPlaying = true;
            }
        }
        assertThat(c3HasPlaying).isTrue();
    }

    @Test
    void asynchronousCourtCompletionNeverEmptiesCourtAndStaysStrictlyFair() throws Exception {
        String token = registerAndGetToken("host_v6_fair@pickleset.vn", "pass1234", "Chủ CLB Công Bằng");

        MvcResult clubRes = mvc.perform(post("/api/clubs")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("name", "CLB Công Bằng"))))
                .andExpect(status().isOk())
                .andReturn();
        long clubId = mapper.readTree(clubRes.getResponse().getContentAsString()).get("id").asLong();

        // 11 players with wide rating spread (2.0 to 4.8)
        double[] ratings = {2.0, 2.3, 2.8, 3.0, 3.1, 3.2, 3.25, 3.3, 3.5, 4.4, 4.8};
        List<Long> pids = new ArrayList<>();
        for (int i = 0; i < ratings.length; i++) {
            MvcResult pr = mvc.perform(post("/api/clubs/" + clubId + "/players")
                            .header("Authorization", "Bearer " + token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(mapper.writeValueAsString(Map.of(
                                    "name", "VĐV " + (i + 1),
                                    "recRating", ratings[i]
                            ))))
                    .andExpect(status().isOk())
                    .andReturn();
            pids.add(mapper.readTree(pr.getResponse().getContentAsString()).get("id").asLong());
        }

        // Create session with explicit per-court hours (Sân 1: 07:30-11:30, Sân 2: 08:00-10:00)
        Map<String, Object> createBody = new LinkedHashMap<>();
        createBody.put("title", "Test Công Bằng & Liên Tục");
        createBody.put("mode", "CLUB");
        createBody.put("courtRotationMode", "SHARED_POOL");
        createBody.put("durationMinutes", 60); // short 60m initial duration to also verify overtime auto-generation!
        createBody.put("courtNames", List.of("Sân 1", "Sân 2"));
        createBody.put("courtOpenTimes", List.of("07:30", "08:00"));
        createBody.put("courtCloseTimes", List.of("11:30", "10:00"));
        createBody.put("playerIds", pids);

        MvcResult sesRes = mvc.perform(post("/api/clubs/" + clubId + "/sessions")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(createBody)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.courts[0].scheduledOpenTime").value("07:30"))
                .andExpect(jsonPath("$.courts[0].scheduledCloseTime").value("11:30"))
                .andExpect(jsonPath("$.courts[1].scheduledOpenTime").value("08:00"))
                .andExpect(jsonPath("$.courts[1].scheduledCloseTime").value("10:00"))
                .andReturn();
        JsonNode created = mapper.readTree(sesRes.getResponse().getContentAsString());
        long sessionId = created.get("session").get("id").asLong();
        long c1Id = created.get("courts").get(0).get("id").asLong();
        long c2Id = created.get("courts").get(1).get("id").asLong();

        MvcResult genRes = mvc.perform(post("/api/sessions/" + sessionId + "/generate")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode detail = mapper.readTree(genRes.getResponse().getContentAsString());

        // Stress test: tick 18 matches asynchronously (Sân 1 finishes 1.5x faster than Sân 2: 3 vs 2),
        // way beyond the initial 60m duration! Neither court may EVER go empty or double-book!
        for (int step = 0; step < 18; step++) {
            long targetCourt = (step % 5 == 2 || step % 5 == 4) ? c2Id : c1Id;
            JsonNode c1Playing = null;
            JsonNode c2Playing = null;
            for (JsonNode m : detail.get("matches")) {
                if ("PLAYING".equals(m.get("status").asText())) {
                    if (m.get("courtId").asLong() == c1Id) c1Playing = m;
                    if (m.get("courtId").asLong() == c2Id) c2Playing = m;
                }
            }
            // Both courts must ALWAYS have a PLAYING match (never "Đã hết lượt chờ")
            assertThat(c1Playing).as("Sân 1 should never run empty at step " + step).isNotNull();
            assertThat(c2Playing).as("Sân 2 should never run empty at step " + step).isNotNull();

            // Zero duplicate players across the two courts
            Set<Long> p1 = Set.of(
                    c1Playing.get("teamAP1").get("id").asLong(), c1Playing.get("teamAP2").get("id").asLong(),
                    c1Playing.get("teamBP1").get("id").asLong(), c1Playing.get("teamBP2").get("id").asLong()
            );
            Set<Long> p2 = Set.of(
                    c2Playing.get("teamAP1").get("id").asLong(), c2Playing.get("teamAP2").get("id").asLong(),
                    c2Playing.get("teamBP1").get("id").asLong(), c2Playing.get("teamBP2").get("id").asLong()
            );
            assertThat(p1).doesNotContainAnyElementsOf(p2);

            long matchToComplete = (targetCourt == c1Id ? c1Playing : c2Playing).get("id").asLong();
            MvcResult res = mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + matchToComplete + "/complete")
                            .header("Authorization", "Bearer " + token))
                    .andExpect(status().isOk())
                    .andReturn();
            detail = mapper.readTree(res.getResponse().getContentAsString());
        }

        // Complete the final 2 playing matches so everyone's count is settled and check strict fairness
        for (int i = 0; i < 2; i++) {
            JsonNode anyPlaying = findPlayingMatch(detail);
            MvcResult res = mvc.perform(post("/api/sessions/" + sessionId + "/matches/" + anyPlaying.get("id").asLong() + "/complete")
                            .header("Authorization", "Bearer " + token))
                    .andExpect(status().isOk())
                    .andReturn();
            detail = mapper.readTree(res.getResponse().getContentAsString());
        }

        int minPlayed = Integer.MAX_VALUE;
        int maxPlayed = Integer.MIN_VALUE;
        for (JsonNode p : detail.get("participants")) {
            int mp = p.get("matchesPlayed").asInt();
            minPlayed = Math.min(minPlayed, mp);
            maxPlayed = Math.max(maxPlayed, mp);
        }
        // Even with asynchronous courts & extreme skill gaps, total spread must be <= 2 (accounting for 4 players currently in-flight on the 2 courts)
        assertThat(maxPlayed - minPlayed).isLessThanOrEqualTo(2);
    }

    private JsonNode findPlayingMatch(JsonNode detail) {
        for (JsonNode m : detail.get("matches")) {
            if ("PLAYING".equals(m.get("status").asText())) {
                return m;
            }
        }
        throw new AssertionError("Expected at least one PLAYING match");
    }

    private JsonNode findParticipant(JsonNode detail, long playerId) {
        for (JsonNode p : detail.get("participants")) {
            if (p.get("playerId").asLong() == playerId) {
                return p;
            }
        }
        throw new AssertionError("Participant not found: " + playerId);
    }

    private String registerAndGetToken(String email, String password, String displayName) throws Exception {
        MvcResult res = mvc.perform(post("/api/auth/register")
                        .with(request -> {
                            request.setRemoteAddr("10.0.4." + Math.abs(email.hashCode() % 200 + 10));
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
