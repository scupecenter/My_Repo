import { z } from 'zod';

const reason = z.string().trim().min(3).max(1000);
const uuid = z.string().uuid();

export const omProblemSchema = z.object({
  reason,
  id: uuid.optional(),
  code: z.string().trim().min(1).max(60).optional(),
  title: z.string().trim().min(1).max(300),
  root_cause: z.string().trim().max(4000).optional(),
  workaround: z.string().trim().max(4000).optional(),
  known_error: z.boolean().optional(),
  state: z.enum(['proposed', 'open', 'known_error', 'resolved', 'closed']).optional(),
  asset_ref: z.string().trim().max(200).optional(),
  cause: z.string().trim().max(200).optional(),
  owner_id: uuid.nullable().optional(),
  ticket_refs: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
}).strict();

export const omFaultSchema = z.object({
  reason,
  ticket_ref: z.string().trim().min(1).max(120),
  ticket_id: uuid.optional(),
  asset_ref: z.string().trim().min(1).max(200),
  cause: z.string().trim().min(1).max(200),
  site_id: uuid.optional(),
  severity: z.enum(['critical', 'major', 'minor']).optional(),
  hub_site: z.boolean().optional(),
  occurred_at: z.string().datetime().optional(),
}).strict();

export const omMajorSchema = z.object({
  reason,
  id: uuid.optional(),
  ticket_ref: z.string().trim().min(1).max(120).optional(),
  ticket_id: uuid.optional(),
  commander_id: uuid.nullable().optional(),
  bridge_link: z.string().trim().max(500).optional(),
  state: z.enum(['declared', 'mitigating', 'resolved', 'closed']).optional(),
  update: z.string().trim().min(1).max(4000).optional(),
}).strict();

export const omImpactSchema = z.object({
  reason,
  ticket_ref: z.string().trim().min(1).max(120),
  ticket_id: uuid.optional(),
  site_id: uuid.optional(),
  circuit_ref: z.string().trim().max(200).optional(),
  users_affected: z.number().int().min(0).max(10_000_000).optional(),
  minutes: z.number().int().min(0).max(1_000_000).optional(),
}).strict();

export const networkChangeSchema = z.object({
  reason,
  id: uuid.optional(),
  code: z.string().trim().min(1).max(60).optional(),
  title: z.string().trim().min(1).max(300),
  kind: z.enum(['configuration', 'software', 'hardware', 'topology', 'power', 'fibre']).optional(),
  risk: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  window_start: z.string().datetime(),
  window_end: z.string().datetime(),
  mop_doc_ref: z.string().trim().max(500).optional(),
  rollback: z.string().trim().max(8000).optional(),
  implementer_id: uuid.nullable().optional(),
  state: z.enum(['draft', 'approved', 'rejected', 'implemented', 'rolled_back', 'closed']).optional(),
  result: z.string().trim().max(4000).optional(),
}).strict();
