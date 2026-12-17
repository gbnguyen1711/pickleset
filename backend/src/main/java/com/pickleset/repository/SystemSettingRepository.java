package com.pickleset.repository;

import com.pickleset.domain.SystemSetting;
import org.springframework.data.jpa.repository.JpaRepository;

/**
 * Data access layer for dynamic {@link SystemSetting} entries keyed by {@code settingKey}.
 */
public interface SystemSettingRepository extends JpaRepository<SystemSetting, String> {
}
