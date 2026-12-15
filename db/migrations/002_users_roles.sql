-- =====================================================================
-- 002 - Logins, sessions, roles and per-role feature switches
-- Roles: ADMIN (always everything + user management), OWNER, STAFF.
-- An admin turns features on/off for OWNER and STAFF in role_features.
-- =====================================================================

CREATE TABLE users (
  id                   BIGSERIAL PRIMARY KEY,
  username             TEXT NOT NULL,
  full_name            TEXT NOT NULL DEFAULT '',
  role                 TEXT NOT NULL CHECK (role IN ('ADMIN', 'OWNER', 'STAFF')),
  password_hash        TEXT NOT NULL,
  is_active            BOOLEAN NOT NULL DEFAULT true,
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at        TIMESTAMPTZ,
  CONSTRAINT users_username_format CHECK (username = lower(btrim(username)) AND username <> '')
);
CREATE UNIQUE INDEX ux_users_username ON users(username);

CREATE TABLE user_sessions (
  token_hash   TEXT PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_agent   TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_user_sessions_user ON user_sessions(user_id);
CREATE INDEX idx_user_sessions_expires ON user_sessions(expires_at);

CREATE TABLE role_features (
  role        TEXT NOT NULL CHECK (role IN ('OWNER', 'STAFF')),
  feature_key TEXT NOT NULL,
  enabled     BOOLEAN NOT NULL DEFAULT false,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role, feature_key)
);

-- Defaults: OWNER gets every feature, STAFF gets day-to-day counter work only.
INSERT INTO role_features (role, feature_key, enabled) VALUES
  ('OWNER', 'BILLING', true), ('OWNER', 'STOCK', true), ('OWNER', 'AUDIT', true),
  ('OWNER', 'TAG_DESIGNER', true), ('OWNER', 'PRINTERS', true), ('OWNER', 'CLOSING', true),
  ('OWNER', 'LEDGERS', true), ('OWNER', 'EXCEL', true), ('OWNER', 'RETIRE', true), ('OWNER', 'RATES', true),
  ('STAFF', 'BILLING', true), ('STAFF', 'STOCK', true), ('STAFF', 'AUDIT', true),
  ('STAFF', 'TAG_DESIGNER', false), ('STAFF', 'PRINTERS', false), ('STAFF', 'CLOSING', false),
  ('STAFF', 'LEDGERS', false), ('STAFF', 'EXCEL', false), ('STAFF', 'RETIRE', false), ('STAFF', 'RATES', false);
