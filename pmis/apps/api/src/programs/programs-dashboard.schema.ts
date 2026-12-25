import { z } from "zod";
import { PROGRAM_ESCALATION_KINDS } from "./programs-dashboard.rules";

const reason = z.string().trim().min(3).max(1000);
const uuid = z.string().uuid();

/** POST /programs/:id/escalations body. The database checks the shape again. */
export const programEscalationSchema = z.object({
  reason,
  committee_id: uuid,
  kind: z.enum(PROGRAM_ESCALATION_KINDS),
  title: z.string().trim().min(1).max(300),
  summary: z.string().trim().max(8000).default(""),
  deviation_summary: z.string().trim().max(8000).default(""),
  risks_summary: z.string().trim().max(8000).default(""),
  options_summary: z.string().trim().max(8000).default(""),
  recommendation: z.string().trim().max(8000).default(""),
  amount: z.number().nonnegative().nullable().optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).nullable().optional(),
  schedule_delta_days: z.number().nonnegative().nullable().optional(),
  sponsor_id: uuid.nullable().optional(),
  due_at: z.string().datetime().nullable().optional(),
  evidence: z.array(z.object({
    kind: z.string().trim().min(1).max(80),
    ref: z.string().trim().min(1).max(500),
    version_label: z.string().trim().min(1).max(80),
    sha256: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
    content_text: z.string().max(200000).optional(),
    title: z.string().trim().max(300).default(""),
  }).strict().refine((e) => e.sha256 || e.content_text, {
    message: "evidence needs a fingerprint or document text",
  })).min(1).max(100),
}).strict();

/** POST /programs/:id/projects/:projectId/unlink body. */
export const programUnlinkSchema = z.object({ reason }).strict();
