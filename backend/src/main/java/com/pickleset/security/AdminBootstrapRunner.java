package com.pickleset.security;

import com.pickleset.domain.Enums;
import com.pickleset.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Startup hook that promotes configured bootstrap emails ({@code SUPER_ADMIN_EMAILS}) to
 * {@link Enums.SystemRole#SUPER_ADMIN} if the corresponding user account already exists.
 * Safely no-ops when the environment variable is unset or blank.
 */
@Component
public class AdminBootstrapRunner implements ApplicationRunner {
    private static final Logger log = LoggerFactory.getLogger(AdminBootstrapRunner.class);

    private final UserRepository userRepository;
    private final UserAuthCache userAuthCache;
    private final String bootstrapEmails;

    public AdminBootstrapRunner(
            UserRepository userRepository,
            UserAuthCache userAuthCache,
            @Value("${pickleset.admin.bootstrap-emails:}") String bootstrapEmails) {
        this.userRepository = userRepository;
        this.userAuthCache = userAuthCache;
        this.bootstrapEmails = bootstrapEmails;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        if (bootstrapEmails == null || bootstrapEmails.isBlank()) {
            return;
        }
        for (String raw : bootstrapEmails.split(",")) {
            String email = raw.trim().toLowerCase();
            if (email.isEmpty()) {
                continue;
            }
            userRepository.findByEmailIgnoreCase(email).ifPresentOrElse(user -> {
                if (user.getSystemRole() != Enums.SystemRole.SUPER_ADMIN) {
                    user.setSystemRole(Enums.SystemRole.SUPER_ADMIN);
                    userRepository.save(user);
                    userAuthCache.evict(user.getId());
                    log.info("[AdminBootstrap] Promoted '{}' (id={}) to SUPER_ADMIN", user.getEmail(), user.getId());
                } else {
                    log.info("[AdminBootstrap] Verified '{}' (id={}) is already SUPER_ADMIN", user.getEmail(), user.getId());
                }
            }, () -> log.info("[AdminBootstrap] Configured SUPER_ADMIN email '{}' not registered yet; skipping", email));
        }
    }
}
