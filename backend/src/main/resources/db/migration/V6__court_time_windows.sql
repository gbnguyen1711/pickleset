-- V6: Optional per-court scheduled start/end hours (HH:mm in Vietnam time, e.g. 08:00 - 10:00)
ALTER TABLE courts ADD COLUMN scheduled_open_time VARCHAR(5);
ALTER TABLE courts ADD COLUMN scheduled_close_time VARCHAR(5);
