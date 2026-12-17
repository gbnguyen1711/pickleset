package com.pickleset.service.admin;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pickleset.domain.SystemSetting;
import com.pickleset.repository.SystemSettingRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Typed reader and writer for runtime {@link SystemSetting} entries stored in {@code system_settings}.
 * Provides safe fallbacks if a setting is missing or contains malformed JSON.
 */
@Service
public class SystemSettingService {
    public static final String KEY_DEFAULT_MAX_CLUBS = "default_max_clubs";
    public static final String KEY_MAINTENANCE_MODE = "maintenance_mode";
    public static final String KEY_ENABLE_REGISTRATION = "enable_registration";
    public static final String KEY_ENABLE_DUPR_RATING = "enable_dupr_rating";
    public static final String KEY_GLOBAL_ANNOUNCEMENT = "global_announcement";

    private final SystemSettingRepository settingRepository;
    private final ObjectMapper objectMapper;

    public SystemSettingService(SystemSettingRepository settingRepository, ObjectMapper objectMapper) {
        this.settingRepository = settingRepository;
        this.objectMapper = objectMapper;
    }

    public record GlobalAnnouncement(boolean enabled, String message, String type) {}

    public int getDefaultMaxClubs() {
        return settingRepository.findById(KEY_DEFAULT_MAX_CLUBS)
                .map(s -> {
                    try {
                        int val = Integer.parseInt(s.getValueJson().trim());
                        return Math.max(1, Math.min(100, val));
                    } catch (NumberFormatException e) {
                        return 10;
                    }
                })
                .orElse(10);
    }

    public boolean isMaintenanceMode() {
        return readBoolean(KEY_MAINTENANCE_MODE, false);
    }

    public boolean isRegistrationEnabled() {
        return readBoolean(KEY_ENABLE_REGISTRATION, true);
    }

    public boolean isDuprRatingEnabled() {
        return readBoolean(KEY_ENABLE_DUPR_RATING, true);
    }

    public GlobalAnnouncement getGlobalAnnouncement() {
        return settingRepository.findById(KEY_GLOBAL_ANNOUNCEMENT)
                .map(s -> {
                    try {
                        JsonNode node = objectMapper.readTree(s.getValueJson());
                        boolean enabled = node.path("enabled").asBoolean(false);
                        String message = node.path("message").asText("");
                        String type = node.path("type").asText("info");
                        return new GlobalAnnouncement(enabled, message, type);
                    } catch (Exception e) {
                        return new GlobalAnnouncement(false, "", "info");
                    }
                })
                .orElse(new GlobalAnnouncement(false, "", "info"));
    }

    public List<SystemSetting> listAll() {
        return settingRepository.findAll();
    }

    @Transactional
    public void upsertSetting(String key, String valueJson, String description, Long updatedByUserId) {
        SystemSetting setting = settingRepository.findById(key).orElseGet(() -> {
            SystemSetting created = new SystemSetting();
            created.setSettingKey(key);
            return created;
        });
        setting.setValueJson(valueJson);
        if (description != null) {
            setting.setDescription(description);
        }
        setting.setUpdatedBy(updatedByUserId);
        setting.setUpdatedAt(Instant.now());
        settingRepository.save(setting);
    }

    @Transactional
    public void updateAnnouncement(boolean enabled, String message, String type, Long updatedByUserId) {
        try {
            String json = objectMapper.writeValueAsString(Map.of(
                    "enabled", enabled,
                    "message", message != null ? message.trim() : "",
                    "type", (type != null && !type.isBlank()) ? type.trim() : "info"
            ));
            upsertSetting(KEY_GLOBAL_ANNOUNCEMENT, json, null, updatedByUserId);
        } catch (Exception e) {
            throw new IllegalArgumentException("Không thể lưu thông báo hệ thống.");
        }
    }

    private boolean readBoolean(String key, boolean defaultValue) {
        return settingRepository.findById(key)
                .map(s -> {
                    String raw = s.getValueJson() != null ? s.getValueJson().trim().toLowerCase() : "";
                    if ("true".equals(raw)) return true;
                    if ("false".equals(raw)) return false;
                    return defaultValue;
                })
                .orElse(defaultValue);
    }
}
