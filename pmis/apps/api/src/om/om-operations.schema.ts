import { z } from "zod";

/** Bodies for /om/operations/* (migration 999724). The database doors check the same rules again. */
const priority = z.enum(["P1", "P2", "P3", "P4"]);
const workType = z.enum(["fault", "PM", "CM", "EM"]);
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/);
const codes = z.array(z.string().trim().regex(/^[a-z0-9_-]{2,60}$/)).max(50).default([]);
const scope = {
  region_id: z.number().int().positive(),
  project_id: z.guid().nullable().optional(),
  site_id: z.guid().nullable().optional(),
};

export const omFaultSchema = z.object({
  ...scope,
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  priority,
  work_type: workType.default("fault"),
  source_ref: z.string().trim().min(1).max(200),
  alarm_code: z.string().trim().max(60).nullable().optional(),
  noc_event_id: z.guid().nullable().optional(),
  required_skills: codes,
  safety_checks: codes,
  runbook_ref: z.string().trim().max(120).nullable().optional(),
  // Item 36 fold (#977/#3106 unique fields) + item 18 asset binding.
  asset_id: z.guid().nullable().optional(),
  serial_id: z.guid().nullable().optional(),
  category: z.enum(["defect", "failure", "preventive", "request", "inspection"]).nullable().optional(),
  reported_at: isoDateTime.nullable().optional(),
  due_at: isoDateTime.nullable().optional(),
  warranty_record_id: z.guid().nullable().optional(),
  contractor_record_id: z.guid().nullable().optional(),
  as_built_record_id: z.guid().nullable().optional(),
  spares_used: z.string().trim().max(1000).nullable().optional(),
  spares_qty: z.number().nonnegative().nullable().optional(),
  remark: z.string().trim().max(2000).nullable().optional(),
  freeze_approved: z.boolean().default(false),
  emergency_exception: z.boolean().default(false),
}).strict();

export const omTransitionSchema = z.object({
  action: z.enum(["respond", "dispatch", "pause", "resume", "resolve", "close", "cancel", "reopen"]),
  assignee_user_id: z.guid().nullable().optional(),
  runbook_acknowledged: z.boolean().default(false),
  pause_reason: z.string().trim().max(40).nullable().optional(),
  note: z.string().trim().max(2000).nullable().optional(),
}).strict();

export const omPmPlanSchema = z.object({
  ...scope,
  code: z.string().trim().regex(/^[a-z0-9_-]{3,60}$/),
  name_en: z.string().trim().min(1).max(200),
  name_ar: z.string().trim().max(200).nullable().optional(),
  job_title: z.string().trim().min(3).max(200),
  priority: priority.default("P3"),
  interval_days: z.number().int().min(1).max(3650),
  first_due_at: isoDateTime,
  required_skills: codes,
  safety_checks: codes,
  runbook_ref: z.string().trim().max(120).nullable().optional(),
  active: z.boolean().default(true),
}).strict();

export const omNocEventSchema = z.object({
  ...scope,
  source_ref: z.string().trim().min(1).max(200),
  site_code: z.string().trim().max(60).nullable().optional(),
  severity: z.enum(["critical", "high", "medium", "low"]).default("medium"),
  alarm_code: z.string().trim().max(60).nullable().optional(),
  planned: z.boolean().default(false),
  started_at: isoDateTime,
  restored_at: isoDateTime.nullable().optional(),
}).strict();

export const omOncallSchema = z.object({
  ...scope,
  source_ref: z.string().trim().min(1).max(200),
  user_id: z.guid(),
  role: z.string().trim().min(1).max(60).default("noc"),
  starts_at: isoDateTime,
  ends_at: isoDateTime,
}).strict();

export const omRunbookSchema = z.object({
  region_id: z.number().int().positive().nullable().optional(),
  code: z.string().trim().regex(/^[a-z0-9_-]{3,60}$/),
  title_en: z.string().trim().min(1).max(200),
  title_ar: z.string().trim().max(200).nullable().optional(),
  version: z.number().int().min(1).default(1),
  steps: z.array(z.string().trim().min(1).max(1000)).min(1).max(100),
  required_skills: codes,
  safety_checks: codes,
  active: z.boolean().default(true),
}).strict();

export const omSkillSchema = z.object({
  region_id: z.number().int().positive(),
  user_id: z.guid(),
  kind: z.enum(["skill", "safety"]),
  code: z.string().trim().regex(/^[a-z0-9_-]{2,60}$/),
  level: z.number().int().min(1).max(5).default(1),
  expires_at: isoDateTime.nullable().optional(),
  evidence_ref: z.string().trim().max(200).nullable().optional(),
}).strict();
