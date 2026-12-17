CREATE TABLE users (
    id BIGSERIAL PRIMARY KEY,
    email VARCHAR(120) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    display_name VARCHAR(80) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE clubs (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    public_slug VARCHAR(64) NOT NULL UNIQUE,
    owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE club_admins (
    id BIGSERIAL PRIMARY KEY,
    club_id BIGINT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_club_admin UNIQUE (club_id, user_id)
);

CREATE TABLE players (
    id BIGSERIAL PRIMARY KEY,
    club_id BIGINT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
    name VARCHAR(80) NOT NULL,
    gender VARCHAR(16) NOT NULL DEFAULT 'UNSPECIFIED',
    rec_rating NUMERIC(4,2) NOT NULL,
    dupr_rating NUMERIC(5,3),
    is_guest BOOLEAN NOT NULL DEFAULT FALSE,
    notes VARCHAR(240),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_players_club ON players(club_id);

CREATE TABLE sessions (
    id BIGSERIAL PRIMARY KEY,
    club_id BIGINT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
    title VARCHAR(120) NOT NULL,
    mode VARCHAR(24) NOT NULL,
    court_rotation_mode VARCHAR(24) NOT NULL,
    duration_minutes INT NOT NULL,
    max_players_per_court INT NOT NULL DEFAULT 8,
    balanced_ratio INT NOT NULL DEFAULT 70,
    public_code VARCHAR(32) NOT NULL UNIQUE,
    status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_sessions_club ON sessions(club_id);

CREATE TABLE courts (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    name VARCHAR(60) NOT NULL,
    display_order INT NOT NULL DEFAULT 1
);

CREATE INDEX idx_courts_session ON courts(session_id);

CREATE TABLE session_players (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    assigned_court_id BIGINT REFERENCES courts(id) ON DELETE SET NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'READY',
    ticket_paid BOOLEAN NOT NULL DEFAULT FALSE,
    matches_played INT NOT NULL DEFAULT 0,
    last_played_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT uq_session_player UNIQUE (session_id, player_id)
);

CREATE INDEX idx_session_players_session ON session_players(session_id);

CREATE TABLE matches (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    court_id BIGINT NOT NULL REFERENCES courts(id) ON DELETE CASCADE,
    round_order INT NOT NULL,
    match_type VARCHAR(20) NOT NULL,
    team_a_p1_id BIGINT NOT NULL REFERENCES players(id),
    team_a_p2_id BIGINT NOT NULL REFERENCES players(id),
    team_b_p1_id BIGINT NOT NULL REFERENCES players(id),
    team_b_p2_id BIGINT NOT NULL REFERENCES players(id),
    score_a INT,
    score_b INT,
    score_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    status VARCHAR(20) NOT NULL DEFAULT 'QUEUED',
    started_at TIMESTAMP WITH TIME ZONE,
    completed_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX idx_matches_session ON matches(session_id);
CREATE INDEX idx_matches_court_status ON matches(court_id, status);
