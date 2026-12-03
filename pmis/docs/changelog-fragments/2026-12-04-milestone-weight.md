---
ar: وزن المرحلة الرئيسية محفوظ ومعروض في محرر سير العمل
en: The weight of a milestone, stored and shown in the workflow editor
---
Restores closed PR #440 (owner decision D53, 2026-11-27). Migration 4156 (mirror `db/sql/4156_milestone_weight.sql`). `PUT /workflow/versions/{version}/milestones/{milestone_code}/weight` (weights.edit, step-up, If-Match, draft only, audited) stores counts-in-weight, percent and group on a milestone; `WorkflowMilestone` gains the three fields. Stored and shown only; no progress calculation reads it.
