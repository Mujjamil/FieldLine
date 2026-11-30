CREATE TABLE location_access (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor uuid NOT NULL REFERENCES users,
  organization uuid NOT NULL REFERENCES organizations,
  action text NOT NULL,
  device_ids uuid[] NOT NULL,
  accessed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX location_access_org_time ON location_access(organization, accessed_at DESC);
