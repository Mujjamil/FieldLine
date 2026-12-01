ALTER TABLE points ADD COLUMN battery_percent smallint CHECK (battery_percent BETWEEN 0 AND 100);
CREATE INDEX points_latest_battery ON points(session, measured DESC) WHERE battery_percent IS NOT NULL;
