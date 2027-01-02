import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import { imageMagicOk } from "./ai-governance";
import { AiService } from "./ai.service";
import { DurableJobsService } from "../jobs/durable-jobs.service";
import { StorageService } from "../documents/storage.service";
import {
  AI_VISUAL_DEFAULTS, checklistItem, parseVisualReply, visualCostAllowed, visualPrompt,
  type AiVisualSettings, type ChecklistItem,
} from "./ai-visual";
import { defectProposalErrors } from "../reports/report-ai-evidence.rules";

const MIMES = ["image/jpeg", "image/png", "image/webp"] as const;
const imageBody = z.object({
  filename: z.string().trim().min(1).max(200),
  mime: z.enum(MIMES),
  content_base64: z.string().min(8).max(14_000_000),
}).strict();
const requestBody = z.object({
  site_id: z.string().uuid().optional(),
  task_id: z.string().uuid().optional(),
  slot_id: z.string().uuid().optional(),
  document_file_id: z.string().uuid().optional(),
  quality_ref: z.string().trim().min(1).max(200).optional(),
  kcp_code: z.string().trim().min(1).max(120).optional(),
  region_id: z.number().int().min(1).max(1000).optional(),
  checklist: z.array(checklistItem).min(1).max(100),
  instruction: z.string().trim().max(500).optional(),
  images: z.array(imageBody).min(1).max(4),
}).strict();
const runBody = z.object({
  instruction: z.string().trim().max(500).optional(),
  images: z.array(imageBody).min(1).max(4),
}).strict();
const decideBody = z.object({
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().trim().max(1000).optional(),
}).strict();

type ImageIn = z.infer<typeof imageBody>;

/**
 * ISDP-09 (migration 12234): AI visual inspection, human reviewer first. The request door validates
 * the relations (quality photo / slot / site / work-order task / KCP code) and the caller's region
 * membership in the database; the model then drafts findings through the one AI door (feature
 * visual_inspection, ai_calls audit, provider locks, daily caps); the draft waits for a person.
 * Approving a draft settles only the draft - it never accepts the photo or the task, sends nothing
 * and deletes nothing. Images are never stored: only their names ride the sources list.
 */
@Injectable()
export class AiVisualService {
  constructor(
    private readonly door: DbDoorService,
    private readonly ai: AiService,
    private readonly durable: DurableJobsService,
    private readonly storage: StorageService,
  ) {
    // INT-08: queued photo inspections run as durable jobs; the human decision stays.
    this.durable.register("ai_visual_run", async (job) => this.runQueued(String(job.payload.inspection_id ?? "")));
  }

  /** Worker: load the stored photo, run the draft as the uploader's queued request. */
  async runQueued(id: string): Promise<Record<string, unknown>> {
    const row = await this.one<Record<string, unknown>>(Prisma.sql`SELECT ai_visual_job_row(${id}::uuid) AS r`);
    if (!row || row.status !== "requested") return { skipped: true, status: row?.status ?? null };
    const settings = await this.settings();
    if (settings.emergency_stop) return { skipped: true, status: "emergency_stop" };
    const key = String(row.storage_key ?? "");
    if (!key) throw new Error("queued inspection has no stored photo");
    const bytes = await this.storage.store.readPlain(key);
    const mime = String(row.mime_type ?? "image/jpeg") as ImageIn["mime"];
    return this.runDraft(id, [{ filename: String(row.photo_name ?? "photo"), mime,
      content_base64: bytes.toString("base64") }], undefined,
      (row.checklist ?? []) as ChecklistItem[], row);
  }

  private one<T>(sql: Prisma.Sql): Promise<T> {
    return this.door.rawDoorR<T>(sql);
  }

  async settings(): Promise<AiVisualSettings> {
    const cfg = await this.one<Partial<AiVisualSettings>>(Prisma.sql`SELECT ai_visual_cfg() AS r`);
    return { ...AI_VISUAL_DEFAULTS, ...cfg };
  }

  /** POST /ai/visual-inspection: register the request, run the model, store the draft for human review. */
  async create(body: unknown): Promise<Record<string, unknown>> {
    const b = parse(requestBody, body);
    const row = await this.one<Record<string, unknown>>(Prisma.sql`SELECT ai_visual_request(${JSON.stringify({
      site_id: b.site_id ?? null, task_id: b.task_id ?? null, slot_id: b.slot_id ?? null,
      document_file_id: b.document_file_id ?? null, quality_ref: b.quality_ref ?? null,
      kcp_code: b.kcp_code ?? null, region_id: b.region_id ?? null, checklist: b.checklist,
    })}::jsonb) AS r`);
    return this.runDraft(String(row.id), b.images, b.instruction, b.checklist, row);
  }

  /** POST /ai/visual-inspection/:id/run: (re)run a requested draft - e.g. one the photo trigger queued. */
  async run(id: string, body: unknown): Promise<Record<string, unknown>> {
    const b = parse(runBody, body);
    const row = await this.get(id);
    if (row.status !== "requested" && row.status !== "draft")
      throw problems.validation([{ path: "/id", code: "invalid", message: "Only a requested or draft inspection can be run." }]);
    return this.runDraft(id, b.images, b.instruction, (row.checklist ?? []) as ChecklistItem[], row);
  }

  private async runDraft(
    id: string, images: ImageIn[], instruction: string | undefined,
    checklist: ChecklistItem[], row: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const settings = await this.settings();
    if (settings.emergency_stop)
      throw problems.validation([{ path: "/emergency_stop", code: "invalid", message: "Visual inspection is stopped by the emergency stop." }]);
    if (images.length > settings.max_images)
      throw problems.validation([{ path: "/images", code: "invalid", message: `At most ${settings.max_images} images per inspection.` }]);
    for (const im of images) {
      const decoded = Buffer.from(im.content_base64, "base64");
      if (decoded.length < 8 || decoded.length > settings.max_image_mb * 1024 * 1024)
        throw problems.badRequest(`Image ${im.filename} is empty or over ${settings.max_image_mb} MB.`);
      if (!imageMagicOk(im.mime, decoded))
        throw problems.badRequest(`Image ${im.filename} content does not match its declared type.`);
    }
    const spent = await this.one<number>(Prisma.sql`SELECT ai_visual_cost_today() AS r`);
    if (!visualCostAllowed(settings, Number(spent ?? 0)))
      throw problems.validation([{ path: "/daily_cost_cap", code: "invalid", message: "The daily visual-inspection cost cap is reached." }]);
    const context = [
      row.site_code ? `Site: ${String(row.site_code)}` : "",
      row.task_code ? `Work order (task): ${String(row.task_code)}` : "",
      row.quality_ref ? `Quality record: ${String(row.quality_ref)}` : "",
      row.kcp_code ? `Key control point: ${String(row.kcp_code)}` : "",
      `Images: ${images.map((i) => i.filename).join(", ")}`,
    ].filter(Boolean);
    const r = await this.ai.runFeature(
      "visual_inspection", visualPrompt(checklist, context, instruction),
      images.map((i) => ({ mime: i.mime, data_base64: i.content_base64 })),
      ["quality_photo", "site", "task"],
      { ...(settings.model ? { model: settings.model } : {}), allowExternal: settings.allow_external },
    );
    let draft;
    try {
      draft = parseVisualReply(r.text, checklist, settings.min_confidence);
    } catch {
      throw problems.validation([{ path: "/model", code: "invalid", message: "The model reply was not a valid visual-inspection draft; the request stays open for a retry." }]);
    }
    const sources = [
      ...(row.document_file_id ? [{ entity: "quality_photo", id: String(row.document_file_id), display: String(row.photo_name ?? row.document_file_id) }] : []),
      ...(row.site_id ? [{ entity: "site", id: String(row.site_id), display: String(row.site_code ?? row.site_id) }] : []),
      ...(row.task_id ? [{ entity: "task", id: String(row.task_id), display: String(row.task_code ?? row.task_id) }] : []),
      ...(row.kcp_code ? [{ entity: "kcp", id: String(row.kcp_code), display: String(row.kcp_code) }] : []),
      ...images.map((i) => ({ entity: "upload", id: i.filename, display: i.filename })),
    ];
    const recorded = await this.one<Record<string, unknown>>(Prisma.sql`SELECT ai_visual_record_draft(${id}::uuid, ${JSON.stringify({
      summary: draft.summary, findings: draft.findings, diff: draft.diff, sources,
      overall_confidence: draft.overall_confidence, low_confidence: draft.low_confidence,
      call_id: r.id, provider: r.routing.provider_used, model: settings.model || null,
      cost_estimate: settings.cost_per_call,
    })}::jsonb) AS r`);
    // A defect proposal needs a position on the photo; the visual draft does
    // not capture one yet, so each finding carries that gap explicitly for
    // the human reviewer instead of looking complete.
    return { ...recorded,
      defect_proposal_problems: draft.findings.map((f) => ({ code: f.code,
        problems: defectProposalErrors({ label: f.code, confidence: f.confidence, position: null }) })) };
  }

  /** GET /ai/visual-inspection?status=: the caller's region-scoped review queue. */
  async list(status: string | undefined): Promise<{ items: unknown[] }> {
    if (status && !["requested", "draft", "approved", "rejected", "expired"].includes(status))
      throw problems.validation([{ path: "/status", code: "invalid", message: "A visual-inspection status." }]);
    return { items: await this.one<unknown[]>(Prisma.sql`SELECT ai_visual_list(${status ?? null}::text, ${100}::int) AS r`) };
  }

  async get(id: string): Promise<Record<string, unknown>> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: "/id", code: "invalid", message: "An inspection id." }]);
    return this.one(Prisma.sql`SELECT ai_visual_get(${id}::uuid) AS r`);
  }

  /** POST /ai/visual-inspection/:id/decision: a person approves or rejects the DRAFT only. */
  async decide(id: string, body: unknown): Promise<Record<string, unknown>> {
    const b = parse(decideBody, body);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: "/id", code: "invalid", message: "An inspection id." }]);
    if (b.decision === "rejected" && !(b.reason && b.reason.length >= 3))
      throw problems.validation([{ path: "/reason", code: "invalid", message: "A rejection needs a reason." }]);
    return this.one(Prisma.sql`SELECT ai_visual_decide(${id}::uuid, ${b.decision}::text, ${b.reason ?? null}::text) AS r`);
  }

  /** GET /ai/visual-inspection/stats: live dashboard/report counts in the caller's scope. */
  async stats(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT ai_visual_stats() AS r`);
  }
}
