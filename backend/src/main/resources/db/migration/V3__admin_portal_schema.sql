-- Stage 1: Admin Portal schema (PostgreSQL 16 & H2 MODE=PostgreSQL compatible)
-- 1. Extend users table (preserves existing token_version added in V2)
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

-- 2. Immutable administrative and security audit log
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

-- 3. Dynamic system configuration & feature flags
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
