-- V7: Simplify PickleSet to single-court club sessions (4-10 players).
-- Drops unused open-play (guest/ticket), multi-court rotation/window, and balanced/mix ratio columns.

ALTER TABLE sessions DROP COLUMN IF EXISTS mode;
ALTER TABLE sessions DROP COLUMN IF EXISTS court_rotation_mode;
ALTER TABLE sessions DROP COLUMN IF EXISTS max_players_per_court;
ALTER TABLE sessions DROP COLUMN IF EXISTS balanced_ratio;
ALTER TABLE sessions DROP COLUMN IF EXISTS minutes_per_match;

ALTER TABLE courts DROP COLUMN IF EXISTS active;
ALTER TABLE courts DROP COLUMN IF EXISTS closing_after_match;
ALTER TABLE courts DROP COLUMN IF EXISTS scheduled_open_time;
ALTER TABLE courts DROP COLUMN IF EXISTS scheduled_close_time;

ALTER TABLE session_players DROP COLUMN IF EXISTS assigned_court_id;
ALTER TABLE session_players DROP COLUMN IF EXISTS ticket_paid;

ALTER TABLE matches DROP COLUMN IF EXISTS match_type;

ALTER TABLE players DROP COLUMN IF EXISTS is_guest;
