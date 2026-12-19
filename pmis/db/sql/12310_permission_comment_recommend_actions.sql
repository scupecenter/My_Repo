-- 12310: comment and recommend become first-class permission actions, independent of
-- review/approve/reject (positions catalogue, decision 362). A comment or a recommendation
-- never approves anything: approve stays its own action, checked by the approvals engine
-- and its separation-of-duties rules. Enum values only here; grants using them are seeded
-- in 12311 (a new enum value cannot be used in the transaction that adds it).
-- Mirror: apps/api/prisma/migrations/12310_permission_comment_recommend_actions/migration.sql (byte-identical).
ALTER TYPE "PermissionAction" ADD VALUE IF NOT EXISTS 'comment';
ALTER TYPE "PermissionAction" ADD VALUE IF NOT EXISTS 'recommend';
