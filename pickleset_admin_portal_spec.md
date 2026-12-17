# ĐẶC TẢ KỸ THUẬT & BẢO MẬT: PHÂN HỆ QUẢN TRỊ `/admin` CHO PICKLESET

> **Phiên bản:** Production-Ready (Khớp 100% `PROJECT_OVERVIEW.md` & các thống nhất với Chủ dự án)
> **Stack thực tế:**
> - **Backend:** Java 21, Spring Boot 3.4.3 (Maven, cổng `8081`), Spring Data JPA (`hibernate.ddl-auto: validate`), Spring Security (Stateless JWT `jjwt 0.12.6`), Flyway (`V1`, `V2`, `V3`), PostgreSQL 16 (Docker `5434:5432`) & H2 in-memory (`MODE=PostgreSQL`) cho test.
> - **Frontend:** React 18.3, TypeScript 5.7, Vite 6.1 (cổng `5173`), React Router v7, Tailwind CSS 3.4, `iconoir-react` (đồng nhất 100% icon).
>
> **Mục tiêu:** Xây dựng phân hệ quản trị hệ thống `/admin` bảo mật nhiều lớp, dễ mở rộng (Scalable), giao diện tối giản tự động ăn theo theme người dùng đang chọn của PickleSet, và **không làm hỏng bất kỳ luồng `HOST`/`CO_HOST` hay test hiện có nào**.

---

## 0. LUẬT THÉP BẮT BUỘC CHO AGENT

1. **Tôn trọng tuyệt đối kiến trúc hiện có:**
   - **KHÔNG** sửa logic phân quyền CLB trong `ClubAdmin.java`, `ClubAuthorizationService.java`, `PairingEngine.java`, `SessionService.java`.
   - Bảng `users` **ĐÃ CÓ SẴN** cột `token_version INT NOT NULL DEFAULT 0` (từ `V2__security_and_cascade_hardening.sql`). **CẤM** tạo lại cột này.
   - File migration mới bắt buộc là **`backend/src/main/resources/db/migration/V3__admin_portal_schema.sql`**.
2. **Tương thích 100% PostgreSQL 16 + H2 (`MODE=PostgreSQL`) + Hibernate `validate`:**
   - **CẤM** dùng kiểu native `CREATE TYPE ... AS ENUM` hoặc `JSONB` (dễ vỡ H2 test trong `SessionFlowIntegrationTest`).
   - Tuân thủ đúng quy ước của `V1`/`V2`: dùng `VARCHAR(20)`/`VARCHAR(32)` kèm `CHECK (...)` cho Enum (ánh xạ `@Enumerated(EnumType.STRING)` trong JPA) và dùng `TEXT` cho chuỗi JSON (`changes_json`, `value_json`).
   - Kiểu thời gian dùng `TIMESTAMP WITH TIME ZONE` (ánh xạ `Instant` trong Java, khớp `User.createdAt`).
3. **Không cài thêm thư viện nặng không cần thiết:**
   - Backend: dùng đúng dependencies đã có trong `backend/pom.xml`.
   - Frontend: **KHÔNG** cài thêm `recharts`, `chart.js`, `mui`, `antd`. Tái sử dụng `tailwindcss`, **100% `iconoir-react`** (không dùng `lucide-react`), `theme.ts`, `index.css` và vẽ biểu đồ 14 ngày bằng **SVG/CSS thuần siêu nhẹ**.
4. **Cấm dữ liệu giả (Zero Mock Data):** Mọi KPI, biểu đồ, bảng danh sách phải truy vấn thật qua Spring Data JPA. Nếu chưa có dữ liệu, hiển thị Empty State gọn gàng.
5. **Làm cuốn chiếu từng Stage:** Chỉ sửa các file trong phạm vi Stage hiện tại. Kết thúc mỗi Stage phải chạy `mvn test` (Backend) hoặc `npm run build` (Frontend) xanh 100%.

---

## 1. BẢN ĐỒ TỔ CHỨC FILE (FILE & PACKAGE MAP)

Để mã nguồn luôn sạch và dễ mở rộng, Agent đặt file mới theo đúng quy hoạch sau:

### Backend (`backend/src/main/java/com/pickleset/`)
*   **Cập nhật file có sẵn:**
    *   `domain/Enums.java` (thêm `SystemRole`, `UserStatus`, `PlanTier`)
    *   `domain/User.java` (thêm các trường mới, giữ nguyên `tokenVersion`)
    *   `security/JwtService.java` (cập nhật record `AuthPrincipal` thêm `SystemRole`)
    *   `security/JwtAuthFilter.java` (kiểm tra `UserStatus.ACTIVE`, gắn `ROLE_<SYSTEM_ROLE>`)
    *   `security/SecurityConfig.java` (bật `@EnableMethodSecurity`, bảo vệ `/api/admin/**`, ghi log `UNAUTHORIZED_ADMIN_ACCESS`)
    *   `web/AuthController.java` (chặn Mass Assignment, kiểm tra `enable_registration`, ghi `last_login_at`, trả thêm `systemRole`, `maxClubs`, `planTier`)
    *   `web/ClubController.java` (kiểm tra giới hạn tạo CLB theo `user.getMaxClubs()` thay vì số cứng)
    *   `web/GlobalExceptionHandler.java` (chuẩn hóa JSON tiếng Việt cho lỗi Validation, `403`, `429`, `503`)
*   **Tạo mới (tách gọn theo module):**
    *   `domain/AdminAuditLog.java`, `domain/SystemSetting.java`
    *   `repository/AdminAuditLogRepository.java`, `repository/SystemSettingRepository.java`
    *   `security/AdminRateLimiter.java`, `security/MaintenanceModeFilter.java`, `security/AdminBootstrapRunner.java`
    *   `service/admin/AdminAuditService.java`, `service/admin/SystemSettingService.java`, `service/admin/AdminDashboardService.java`, `service/admin/AdminUserService.java`, `service/admin/AdminClubService.java`
    *   `web/admin/AdminDtos.java`, `web/admin/AdminOverviewController.java`, `web/admin/AdminUserController.java`, `web/admin/AdminClubController.java`, `web/admin/AdminRatingController.java`, `web/admin/AdminSettingController.java`, `web/admin/AdminAuditController.java`
    *   `web/PublicSystemController.java` (chứa `GET /api/public/system-config`)

### Frontend (`frontend/src/`)
*   **Cập nhật file có sẵn:**
    *   `types.ts` (thêm `SystemRole`, cập nhật `AuthResponse`, thêm Admin DTO types)
    *   `api.ts` (thêm các hàm gọi `/api/admin/**` và `/api/public/system-config`, xử lý `503 Maintenance`)
    *   `App.tsx` (thêm nhánh `<Route path="/admin/*" ... />` dùng `React.lazy` + `Suspense`, thêm Global Banner & Maintenance Screen)
    *   `pages/SettingsPage.tsx` (thêm nút `"Quản trị hệ thống"` chỉ hiện khi `systemRole !== 'USER'`, đồng thời cập nhật hiển thị hạn mức CLB đọc theo `user.maxClubs`)
*   **Tạo mới:**
    *   `components/admin/AdminRoute.tsx`
    *   `components/admin/AdminLayout.tsx`
    *   `components/admin/ConfirmActionModal.tsx`
    *   `pages/admin/AdminOverviewPage.tsx`
    *   `pages/admin/AdminUsersPage.tsx`
    *   `pages/admin/AdminClubsPage.tsx`
    *   `pages/admin/AdminRatingsPage.tsx`
    *   `pages/admin/AdminSettingsPage.tsx`
    *   `pages/admin/AdminAuditLogsPage.tsx`

---

## 2. KIẾN TRÚC BẢO MẬT NHIỀP LỚP (DEFENSE-IN-DEPTH)

### 2.1. Ma trận Phân quyền `SystemRole` (4 cấp)

| `SystemRole` | Spring Authority | Quyền hạn cụ thể |
| :--- | :--- | :--- |
| **`USER`** *(Mặc định)* | `ROLE_USER` | Người chơi / Chủ CLB bình thường. Bị chặn hoàn toàn khỏi `/admin` và `/api/admin/**`. |
| **`SUPPORT`** | `ROLE_SUPPORT` | **Chỉ đọc (`GET`):** Xem Tổng quan, danh sách User, CLB, Buổi đánh, Đo trình để hỗ trợ. Không được sửa/xóa. |
| **`MODERATOR`** | `ROLE_MODERATOR` | Quyền `SUPPORT` + Khóa/Mở khóa User, Force Logout, Chỉnh `maxClubs`/`planTier`, Chuyển Chủ CLB, Đóng buổi đánh bị treo, Xóa CLB rác. |
| **`SUPER_ADMIN`** | `ROLE_SUPER_ADMIN` | Toàn quyền: Đổi `SystemRole`, sửa `system_settings` (kể cả `maintenance_mode`), xem & xuất CSV `admin_audit_logs`. |

### 2.2. Xác thực & Thu hồi phiên tức thì (`JwtAuthFilter.java`)
1. `JwtAuthFilter` vẫn truy vấn `userRepository.findById(userId)` và kiểm tra `u.getTokenVersion() == principal.tokenVersion()`.
2. Kiểm tra thêm **`u.getStatus() == UserStatus.ACTIVE`**. Nếu `SUSPENDED`, từ chối ngay (trả JSON tiếng Việt `403` / `401` nêu rõ tài khoản đã bị tạm khóa).
3. Lấy `u.getSystemRole()` **trực tiếp từ DB** (không tin payload JWT) để tạo `SimpleGrantedAuthority("ROLE_" + u.getSystemRole().name())` gắn vào `SecurityContextHolder`.
4. Khi Admin thực hiện **Khóa tài khoản**, **Force Logout**, hoặc **Hạ quyền**, tăng `user.tokenVersion = user.tokenVersion + 1` -> vô hiệu hóa mọi JWT cũ ngay lập tức.

### 2.3. Bảo vệ Route, Rate Limit & Chốt An Toàn
*   **Route Guard (`SecurityConfig.java`):**
    *   Bật `@EnableMethodSecurity`.
    *   Mở công khai `GET /api/public/system-config` (nằm trong `/api/public/**` đã mở sẵn).
    *   Khóa `/api/admin/**` yêu cầu `hasAnyRole("SUPPORT", "MODERATOR", "SUPER_ADMIN")`.
    *   Gắn `@PreAuthorize` cụ thể trên từng method trong các `Admin*Controller`.
    *   Trong `AccessDeniedHandler`: nếu user gọi `/api/admin/**` mà không đủ quyền -> trả `403` JSON tiếng Việt **và** gọi `AdminAuditService` ghi 1 dòng `UNAUTHORIZED_ADMIN_ACCESS` kèm IP, đường dẫn.
*   **Rate Limiting (`AdminRateLimiter.java`):**
    *   Tách biệt với `AuthRateLimiter.java`:
        *   `GET /api/admin/**`: tối đa `60 req / 60s` mỗi `(userId + IP)`.
        *   `POST/PUT/PATCH/DELETE /api/admin/**`: tối đa `20 req / 60s` mỗi `(userId + IP)`.
    *   Vượt ngưỡng trả HTTP `429 Too Many Requests` (JSON tiếng Việt).
*   **Anti-Footgun & Chống Mass Assignment:**
    *   `AuthController.register` gán cứng `systemRole = USER`, `status = ACTIVE`, `planTier = FREE`, `maxClubs` lấy từ `system_settings` (mặc định `10`).
    *   Cấm Admin tự khóa (`SUSPENDED`) hoặc tự hạ quyền (`systemRole`) chính mình.
    *   Cấm hạ quyền hoặc khóa nếu đó là `SUPER_ADMIN` duy nhất đang `ACTIVE`.
    *   `AdminAuditLog` là **bất biến (Immutable)** — chỉ có `INSERT` nội bộ và `GET`.
    *   Tuyệt đối không bao giờ trả về `passwordHash` trong bất kỳ DTO nào.
    *   Giới hạn `size` phân trang tối đa `100` để chống DoS.

---

## 3. THIẾT KẾ DATABASE (`V3__admin_portal_schema.sql`)

```sql
-- 1. Mở rộng bảng users (giữ nguyên token_version đã có ở V2; tách lệnh ALTER để tương thích 100% PostgreSQL 16 & H2)
ALTER TABLE users ADD COLUMN system_role VARCHAR(20) NOT NULL DEFAULT 'USER';
ALTER TABLE users ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE users ADD COLUMN suspended_reason VARCHAR(240);
ALTER TABLE users ADD COLUMN suspended_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE users ADD COLUMN max_clubs INT NOT NULL DEFAULT 10;
ALTER TABLE users ADD COLUMN plan_tier VARCHAR(20) NOT NULL DEFAULT 'FREE';
ALTER TABLE users ADD COLUMN last_login_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE users ADD CONSTRAINT chk_users_system_role
    CHECK (system_role IN ('USER', 'SUPPORT', 'MODERATOR', 'SUPER_ADMIN'));
ALTER TABLE users ADD CONSTRAINT chk_users_status
    CHECK (status IN ('ACTIVE', 'SUSPENDED'));
ALTER TABLE users ADD CONSTRAINT chk_users_plan_tier
    CHECK (plan_tier IN ('FREE', 'PRO', 'ENTERPRISE'));

CREATE INDEX idx_users_system_role ON users(system_role);
CREATE INDEX idx_users_status ON users(status);

-- 2. Nhật ký kiểm toán bất biến
CREATE TABLE admin_audit_logs (
    id BIGSERIAL PRIMARY KEY,
    actor_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    actor_email VARCHAR(120),
    actor_role VARCHAR(20) NOT NULL,
    action VARCHAR(64) NOT NULL,
    target_type VARCHAR(32) NOT NULL,
    target_id VARCHAR(64),
    changes_json TEXT,
    reason VARCHAR(240),
    ip_address VARCHAR(64),
    user_agent VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_audit_logs_created_at ON admin_audit_logs(created_at DESC);
CREATE INDEX idx_audit_logs_action ON admin_audit_logs(action);
CREATE INDEX idx_audit_logs_actor_id ON admin_audit_logs(actor_id);

-- 3. Cấu hình hệ thống & Feature Flags
CREATE TABLE system_settings (
    setting_key VARCHAR(64) PRIMARY KEY,
    value_json TEXT NOT NULL,
    description VARCHAR(240),
    updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO system_settings (setting_key, value_json, description) VALUES
('default_max_clubs', '10', 'Số CLB tối đa mặc định cho tài khoản mới'),
('maintenance_mode', 'false', 'Bật/tắt chế độ bảo trì toàn hệ thống'),
('enable_registration', 'true', 'Cho phép đăng ký tài khoản mới'),
('enable_dupr_rating', 'true', 'Bật/tắt tính năng đo trình DUPR'),
('global_announcement', '{"enabled":false,"message":"","type":"info"}', 'Thông báo hiển thị trên thanh banner toàn app');
```

### Khởi tạo `SUPER_ADMIN` đầu tiên (`AdminBootstrapRunner`)
*   Thêm vào `backend/src/main/resources/application.yml`:
    ```yaml
    pickleset:
      admin:
        bootstrap-emails: ${SUPER_ADMIN_EMAILS:}
    ```
*   `AdminBootstrapRunner implements ApplicationRunner`: khi ứng dụng khởi động, đọc danh sách email (phân tách bởi dấu phẩy), nếu email đã tồn tại trong `users` và chưa phải `SUPER_ADMIN` thì tự động nâng lên `SUPER_ADMIN` và in 1 dòng log xác nhận. Nếu rỗng -> bỏ qua an toàn.

---

## 4. CHI TIẾT 6 PHÂN HỆ & API (`/api/admin/**`)

1. **Tổng quan & Sức khỏe (`GET /api/admin/overview`):**
   * 4 KPI thật: Tổng `users` (+ mới 7 ngày), Tổng `clubs`, Tổng `sessions` & `matches` có `status = COMPLETED`, Số `sessions` đang `LIVE`.
   * Chuỗi tăng trưởng 14 ngày gần nhất (`users` mới và `sessions` mới theo từng ngày).
   * System Health: DB status (`SELECT 1`), JVM Uptime (`ManagementFactory.getRuntimeMXBean().getUptime()`), JVM Memory (used/max MB).
2. **Quản lý Tài khoản (`/api/admin/users`):**
   * `GET /api/admin/users?page=0&size=20&search=&status=&role=&tier=` (kèm số CLB đang sở hữu).
   * `GET /api/admin/users/{id}` (chi tiết + danh sách CLB `HOST`/`CO_HOST` + `lastLoginAt`).
   * `PATCH /api/admin/users/{id}/status` (`MODERATOR+`, khóa/mở khóa + lý do, khóa -> tăng `tokenVersion`).
   * `PATCH /api/admin/users/{id}/quota` (`MODERATOR+`, chỉnh `maxClubs` & `planTier`).
   * `PATCH /api/admin/users/{id}/role` (`SUPER_ADMIN` only, đổi `systemRole` có chốt chống tự hạ quyền & luôn giữ >= 1 `SUPER_ADMIN`).
   * `POST /api/admin/users/{id}/force-logout` (`MODERATOR+`, tăng `tokenVersion + 1`).
3. **Quản lý CLB & Buổi đánh (`/api/admin/clubs`, `/api/admin/sessions`):**
   * `GET /api/admin/clubs?page=0&size=20&search=` (tên CLB, `publicSlug`, email chủ CLB, số `players`, số `sessions`, có đang `LIVE` không).
   * `GET /api/admin/clubs/{id}` (chỉ đọc: danh sách `club_admins`, 10 `sessions` gần nhất).
   * `PATCH /api/admin/clubs/{id}/transfer-owner` (`MODERATOR+`, `@Transactional`: đổi `clubs.owner_id` sang user mới, cập nhật `club_admins` user mới thành `HOST` và chủ cũ thành `CO_HOST`).
   * `POST /api/admin/sessions/{sessionId}/force-close` (`MODERATOR+`, `@Transactional`: chuyển `sessions.status` từ `LIVE` -> `ENDED`, đóng an toàn các trận `PLAYING`/`QUEUED`).
   * `DELETE /api/admin/clubs/{id}` (`MODERATOR+`, `@Transactional`: xóa `matches` theo từng `session` trước khi xóa `club` để không vướng khóa ngoại `matches.team_*_id -> players.id`, sau đó tận dụng `ON DELETE CASCADE` cho các bảng con còn lại).
4. **Thống kê Đo trình (`GET /api/admin/ratings/analytics`):**
   * Truy vấn bảng `players`: tổng VĐV, số khách lẻ (`is_guest = true`), số VĐV có `dupr_rating`.
   * Phân bổ `rec_rating` theo 5 nhóm: `< 2.5`, `2.5 - 3.0`, `3.0 - 3.5`, `3.5 - 4.0`, `> 4.0`.
   * Top 20 VĐV có `rec_rating` cao nhất kèm tên CLB.
5. **Cấu hình Hệ thống (`/api/admin/settings` & `/api/public/system-config`):**
   * `GET /api/admin/settings` (`SUPPORT+`) & `PUT /api/admin/settings` (`SUPER_ADMIN` only).
   * `GET /api/public/system-config` (công khai cho Frontend đọc khi mở app).
   * `MaintenanceModeFilter`: khi `maintenance_mode = true`, chặn các request của `USER` thường bằng HTTP `503` JSON tiếng Việt (vẫn cho phép `/api/auth/login`, `/api/public/system-config` và tài khoản Admin hoạt động bình thường).
6. **Nhật ký Kiểm toán (`/api/admin/audit-logs`):**
   * `GET /api/admin/audit-logs?page=0&size=30&action=&actorEmail=` (`SUPER_ADMIN` only).
   * `GET /api/admin/audit-logs/export` (`SUPER_ADMIN` only, trả file CSV UTF-8 có BOM `\uFEFF` để mở tiếng Việt chuẩn trên Excel).

---

## 5. THIẾT KẾ GIAO DIỆN FRONTEND `/admin`

*   **Code Splitting:** Trong `App.tsx`, đặt `<Route path="/admin/*" />` ngang hàng với `/s/:publicCode` và `*`. Dùng `React.lazy()` + `<Suspense>` cho toàn bộ trang trong `pages/admin/`.
*   **`AdminLayout` tối giản & đồng bộ Theme:**
    *   Tự động ăn theo theme người dùng đang chọn thông qua biến CSS của PickleSet (`theme.ts`, `index.css`, `tailwind.config.js`), font `Be Vietnam Pro` và bộ icon `iconoir-react`.
    *   Bỏ thanh Bottom Navigation 5 tab của người chơi; dùng Sidebar mảnh bên trái (`w-60` Desktop, Drawer Mobile) gồm 6 mục + nút `← Quay lại PickleSet`.
*   **Phân quyền trên UI:**
    *   Nút `"Quản trị hệ thống"` đặt gọn trong `SettingsPage.tsx`, chỉ hiển thị khi `user.systemRole !== 'USER'`.
    *   Nếu `systemRole === 'SUPPORT'`, ẩn toàn bộ nút sửa/xóa/khóa.
    *   Nếu `systemRole === 'MODERATOR'`, ẩn mục đổi `SystemRole`, mục sửa `system_settings` và mục `Audit Logs`.
*   **An toàn thao tác:** Modal xác nhận bắt buộc (`ConfirmActionModal`) cho Khóa tài khoản, Xóa CLB (bắt nhập lại tên CLB), Đổi `SystemRole` và Bật `maintenance_mode`.
