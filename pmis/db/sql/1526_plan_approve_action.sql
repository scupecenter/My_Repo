-- 1526_plan_approve_action: item 28 (owner decision 2026-12-01, option 3) - an explicit "Approve plan" action per site. Approving the plan of a site
-- freezes its baseline: the baseline date of every planned task becomes its planned date, and the site records who approved and when (audited).
-- This migration only adds the permission action value and the two sites columns; the function and its grants follow in 1527, because an enum value
-- cannot be referenced in the same transaction that added it (the 044 convention).
-- Additive on data; no table or permission change beyond the new enum value and columns. The action is off by default: no permission profile gets it here.
-- Mirror: apps/api/prisma/migrations/1526_plan_approve_action/migration.sql (kept byte-identical).

ALTER TYPE "PermissionAction" ADD VALUE IF NOT EXISTS 'approve_plan';

ALTER TABLE sites ADD COLUMN IF NOT EXISTS plan_approved_at timestamptz;
ALTER TABLE sites ADD COLUMN IF NOT EXISTS plan_approved_by uuid;
COMMENT ON COLUMN sites.plan_approved_at IS '1526: when the plan of the site was last approved (the baseline freeze of item 28).';
COMMENT ON COLUMN sites.plan_approved_by IS '1526: who approved the plan of the site last.';
