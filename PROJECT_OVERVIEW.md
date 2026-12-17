# Tổng quan Cấu trúc Dự án PickleSet (Bao gồm Phân hệ `/admin`)

## 1. Cây thư mục dự án (`PickleSet/`)

```text
PickleSet/
├── docker-compose.yml                         # PostgreSQL 16 (5434:5432)
├── pickleset_admin_portal_spec.md             # Đặc tả kỹ thuật & bảo mật phân hệ /admin
├── PROJECT_OVERVIEW.md
├── backend/                                   # Java 21 + Spring Boot 3.4.3 (Maven, cổng 8081)
│   ├── pom.xml
│   └── src/
│       ├── main/
│       │   ├── java/com/pickleset/
│       │   │   ├── PickleSetApplication.java
│       │   │   ├── domain/
│       │   │   │   ├── AdminAuditLog.java
│       │   │   │   ├── Club.java
│       │   │   │   ├── ClubAdmin.java
│       │   │   │   ├── Court.java
│       │   │   │   ├── Enums.java
│       │   │   │   ├── Match.java
│       │   │   │   ├── Player.java
│       │   │   │   ├── Session.java
│       │   │   │   ├── SessionPlayer.java
│       │   │   │   ├── SystemSetting.java
│       │   │   │   └── User.java
│       │   │   ├── repository/
│       │   │   │   ├── AdminAuditLogRepository.java
│       │   │   │   ├── ClubAdminRepository.java
│       │   │   │   ├── ClubRepository.java
│       │   │   │   ├── CourtRepository.java
│       │   │   │   ├── MatchRepository.java
│       │   │   │   ├── PlayerRepository.java
│       │   │   │   ├── SessionPlayerRepository.java
│       │   │   │   ├── SessionRepository.java
│       │   │   │   ├── SystemSettingRepository.java
│       │   │   │   └── UserRepository.java
│       │   │   ├── security/
│       │   │   │   ├── AdminBootstrapRunner.java
│       │   │   │   ├── AdminRateLimiter.java
│       │   │   │   ├── AuthRateLimiter.java
│       │   │   │   ├── ClubAuthorizationService.java
│       │   │   │   ├── JwtAuthFilter.java
│       │   │   │   ├── JwtService.java
│       │   │   │   ├── MaintenanceModeFilter.java
│       │   │   │   └── SecurityConfig.java
│       │   │   ├── service/
│       │   │   │   ├── PairingEngine.java
│       │   │   │   ├── SessionService.java
│       │   │   │   └── admin/
│       │   │   │       ├── AdminAuditService.java
│       │   │   │       ├── AdminClubService.java
│       │   │   │       ├── AdminDashboardService.java
│       │   │   │       ├── AdminUserService.java
│       │   │   │       └── SystemSettingService.java
│       │   │   └── web/
│       │   │       ├── AuthController.java
│       │   │       ├── ClubController.java
│       │   │       ├── GlobalExceptionHandler.java
│       │   │       ├── PublicSessionController.java
│       │   │       ├── PublicSystemController.java
│       │   │       ├── SessionController.java
│       │   │       ├── SessionDtos.java
│       │   │       └── admin/
│       │   │           ├── AdminAuditController.java
│       │   │           ├── AdminClubController.java
│       │   │           ├── AdminDtos.java
│       │   │           ├── AdminOverviewController.java
│       │   │           ├── AdminRatingController.java
│       │   │           ├── AdminSettingController.java
│       │   │           └── AdminUserController.java
│       │   └── resources/
│       │       ├── application.yml
│       │       └── db/migration/
│       │           ├── V1__init_schema.sql
│       │           ├── V2__security_and_cascade_hardening.sql
│       │           └── V3__admin_portal_schema.sql
│       └── test/
│           ├── java/com/pickleset/
│           │   ├── security/Stage2SecurityIntegrationTest.java
│           │   ├── service/PairingEngineTest.java
│           │   ├── web/SessionFlowIntegrationTest.java
│           │   └── web/admin/AdminPortalIntegrationTest.java
│           └── resources/application.yml      # H2 in-memory (MODE=PostgreSQL)
└── frontend/                                  # React 18 + TypeScript + Vite (cổng 5173)
    ├── index.html
    ├── package.json
    ├── postcss.config.js
    ├── tailwind.config.js
    ├── tsconfig.json
    ├── vite.config.ts
    ├── public/manifest.json
    └── src/
        ├── main.tsx
        ├── App.tsx
        ├── api.ts
        ├── types.ts
        ├── theme.ts
        ├── index.css
        ├── vite-env.d.ts
        ├── components/
        │   ├── NoClubEmptyState.tsx
        │   ├── PlayerAvatar.tsx
        │   ├── SkillSelfCheckModal.tsx
        │   └── admin/
        │       ├── AdminLayout.tsx
        │       ├── AdminRoute.tsx
        │       └── ConfirmActionModal.tsx
        ├── lib/
        │   ├── canvasExport.ts
        │   └── localSessionEngine.ts
        └── pages/
            ├── AuthPage.tsx
            ├── ClubRosterPage.tsx
            ├── QuickLobbyWorkspace.tsx
            ├── SessionBuilderPage.tsx
            ├── SessionHistoryPage.tsx
            ├── SessionLivePage.tsx
            ├── SettingsPage.tsx
            └── admin/
                ├── AdminAuditLogsPage.tsx
                ├── AdminClubsPage.tsx
                ├── AdminOverviewPage.tsx
                ├── AdminPortalApp.tsx
                ├── AdminRatingsPage.tsx
                ├── AdminSettingsPage.tsx
                └── AdminUsersPage.tsx
```

---

## 2. Cấu trúc Database (PostgreSQL 16 + Flyway `V1` → `V3`, Hibernate `ddl-auto: validate`)

10 bảng chính:
- **`users`**: `id`, `email`, `password_hash`, `display_name`, `token_version`, `system_role` (`USER` | `SUPPORT` | `MODERATOR` | `SUPER_ADMIN`), `status` (`ACTIVE` | `SUSPENDED`), `suspended_reason`, `suspended_at`, `max_clubs` (default `10`), `plan_tier` (`FREE` | `PRO` | `ENTERPRISE`), `last_login_at`, `created_at`.
- **`clubs`**, **`club_admins`** (`HOST` | `CO_HOST`), **`players`**, **`sessions`**, **`courts`**, **`session_players`**, **`matches`**.
- **`admin_audit_logs`** *(bất biến / append-only)*: `id`, `actor_id`, `actor_email`, `actor_role`, `action`, `target_type`, `target_id`, `changes_json`, `reason`, `ip_address`, `user_agent`, `created_at`.
- **`system_settings`**: `setting_key` PK, `value_json`, `description`, `updated_by`, `updated_at` (`default_max_clubs`, `maintenance_mode`, `enable_registration`, `enable_dupr_rating`, `global_announcement`).

---

## 3. Kiến trúc Auth & Bảo mật Nhiều Lớp

- **Stateless JWT + DB Verification (`JwtService`, `JwtAuthFilter`):** Mỗi request đối chiếu trực tiếp với DB: `token_version` khớp, `status == ACTIVE` (khóa tài khoản/ép đăng xuất/hạ quyền vô hiệu hóa token cũ tức thì), và nạp `ROLE_<SYSTEM_ROLE>` từ DB (không tin JWT payload).
- **Tách bạch RBAC:** `ClubRole` (`HOST`/`CO_HOST`) điều phối CLB; `SystemRole` (`USER`/`SUPPORT`/`MODERATOR`/`SUPER_ADMIN`) bảo vệ `/api/admin/**` qua `SecurityConfig` + `@PreAuthorize`.
- **Rate Limiting kép:** `AuthRateLimiter` (15 req/60s cho login/register) và `AdminRateLimiter` (60 đọc / 20 ghi mỗi 60s trên `/api/admin/**`).
- **Maintenance Mode (`MaintenanceModeFilter`):** Trả HTTP `503` cho user thường khi bật bảo trì nhưng cho phép `/api/auth/login`, `/api/public/system-config` và tài khoản Admin hoạt động bình thường.
- **Bootstrap Super Admin (`AdminBootstrapRunner`):** Đọc biến môi trường `SUPER_ADMIN_EMAILS` khi khởi động server để nâng quyền tự động.
