-- V5: Support 11-point (~18m) vs 15-point (~22m) scoring formats (including 3-4m water breaks)
-- and dynamic mid-session court open/close/close-after-match orchestration.

ALTER TABLE sessions ADD COLUMN target_score INTEGER NOT NULL DEFAULT 11;
ALTER TABLE sessions ADD COLUMN minutes_per_match INTEGER NOT NULL DEFAULT 18;
ALTER TABLE courts ADD COLUMN active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE courts ADD COLUMN closing_after_match BOOLEAN NOT NULL DEFAULT FALSE;
