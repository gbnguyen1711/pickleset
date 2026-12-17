ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 0;

CREATE INDEX idx_club_admins_user ON club_admins(user_id);
CREATE INDEX idx_sessions_club_created ON sessions(club_id, created_at DESC);
CREATE INDEX idx_matches_session_status ON matches(session_id, status);
