-- V4: Scheduled court start time, player check-in/out timestamps, and latecomer fairness offset
ALTER TABLE sessions ADD COLUMN scheduled_start_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE session_players ADD COLUMN checked_in_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE session_players ADD COLUMN checked_out_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE session_players ADD COLUMN fairness_offset INT NOT NULL DEFAULT 0;
