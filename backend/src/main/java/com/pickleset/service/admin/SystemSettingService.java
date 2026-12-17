package com.pickleset.service.admin;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pickleset.domain.SystemSetting;
import com.pickleset.repository.SystemSettingRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Typed reader and writer for runtime {@link SystemSetting} entries stored in {@code system_settings}.
 * Caches the full settings snapshot in memory with a short TTL (default 60s) and immediately
 * invalidates on every write, avoiding a remote DB round-trip inside {@code MaintenanceModeFilter}
 * on every incoming HTTP request.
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
    private final long cacheTtlMs;

    private volatile Map<String, String> cachedValues;
    private volatile long cacheExpiresAtMs;

    public SystemSettingService(
            SystemSettingRepository settingRepository,
            ObjectMapper objectMapper,
            @Value("${app.cache.settings-ttl-ms:60000}") long cacheTtlMs) {
        this.settingRepository = settingRepository;
        this.objectMapper = objectMapper;
        this.cacheTtlMs = Math.max(0L, cacheTtlMs);
    }

    public record GlobalAnnouncement(boolean enabled, String message, String type) {}

    private Map<String, String> loadSettingsSnapshot() {
        long now = System.currentTimeMillis();
        Map<String, String> current = cachedValues;
        if (cacheTtlMs > 0 && current != null && now < cacheExpiresAtMs) {
            return current;
        }
        Map<String, String> fresh = new HashMap<>();
        for (SystemSetting s : settingRepository.findAll()) {
            if (s.getSettingKey() != null && s.getValueJson() != null) {
                fresh.put(s.getSettingKey(), s.getValueJson());
            }
        }
        Map<String, String> immutable = Map.copyOf(fresh);
        if (cacheTtlMs > 0) {
            cachedValues = immutable;
            cacheExpiresAtMs = now + cacheTtlMs;
        }
        return immutable;
    }

    public void invalidateCache() {
        cachedValues = null;
        cacheExpiresAtMs = 0L;
    }

    public int getDefaultMaxClubs() {
        String raw = loadSettingsSnapshot().get(KEY_DEFAULT_MAX_CLUBS);
        if (raw == null) return 10;
        try {
            int val = Integer.parseInt(raw.trim());
            return Math.max(1, Math.min(100, val));
        } catch (NumberFormatException e) {
            return 10;
        }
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
        String raw = loadSettingsSnapshot().get(KEY_GLOBAL_ANNOUNCEMENT);
        if (raw == null) return new GlobalAnnouncement(false, "", "info");
        try {
            JsonNode node = objectMapper.readTree(raw);
            boolean enabled = node.path("enabled").asBoolean(false);
            String message = node.path("message").asText("");
            String type = node.path("type").asText("info");
            return new GlobalAnnouncement(enabled, message, type);
        } catch (Exception e) {
            return new GlobalAnnouncement(false, "", "info");
        }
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
        invalidateCache();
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
        String raw = loadSettingsSnapshot().get(key);
        if (raw == null) return defaultValue;
        String normalized = raw.trim().toLowerCase();
        if ("true".equals(normalized)) return true;
        if ("false".equals(normalized)) return false;
        return defaultValue;
    }
}
