-- =====================================================================
-- 009 - Staff audit by metal (client meeting, Dec 2026): pick Gold / Silver / Imitation,
-- then a category of that metal, and audit just those items.
-- =====================================================================
ALTER TABLE audit_sessions ADD COLUMN metal_filter TEXT NOT NULL DEFAULT 'ALL';
