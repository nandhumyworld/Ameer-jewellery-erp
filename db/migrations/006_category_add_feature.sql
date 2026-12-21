-- =====================================================================
-- 006 - "Add categories" from the Stock page (client meeting, Dec 2026).
-- The admin decides per role who may add a category. Default: Owner yes, Staff no.
-- New categories must have a code (prefix) no other category uses; the old shared
-- codes (C, TI, D, M, T - silver and gold with different number ranges) stay as they are,
-- so the rule is enforced by the app, not by a unique index.
-- =====================================================================
INSERT INTO role_features (role, feature_key, enabled) VALUES
  ('OWNER', 'CATEGORY_ADD', true),
  ('STAFF', 'CATEGORY_ADD', false)
ON CONFLICT (role, feature_key) DO NOTHING;
