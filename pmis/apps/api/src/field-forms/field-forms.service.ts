import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { evaluateQc, isQcPoint, qcAiDraft, qcDecisionErrors, qcFormSettings, qcLinkErrors, qcOverall, qcReport, qcTemplateErrors, type QcFormSettings, type QcPointSetting } from './kcp-smart-qc.rules';
import { guardPngSignature } from '../documents/file-guard';
import { fieldFormToTemplateDef, validateAnswers } from '../template-engine/template-engine';

const code = z.string().regex(/^[a-z0-9_]{2,30}$/);
const qcDef = z.object({
  kind: z.enum(['kcp', 'smart_qc']), severity: z.enum(['critical', 'major', 'minor']),
  on_fail: z.enum(['none', 'snag', 'ncr', 'snag_ncr']), blocking: z.boolean(),
  optional: z.boolean().optional(),
  measurement: z.object({
    unit: z.string().trim().min(1).max(20),
    min: z.number().finite().nullable().optional(), max: z.number().finite().nullable().optional(),
    required: z.boolean(),
  }).strict().nullable().optional(),
  comment_required_on_fail: z.boolean().optional(),
  snag_type_code: z.string().regex(/^[A-Z][A-Z0-9_]{1,30}$/).optional(),
  snag_scope: z.enum(['CW', 'TE']).optional(),
  ncr_stage: z.enum(['CW QC', 'TE QC', 'CW PAC', 'CW FAC', 'TE PAC', 'TE FAC']).optional(),
  ncr_target_days: z.number().int().min(0).max(365).optional(),
}).strict();
const qualityDef = z.object({
  enabled: z.boolean(), independent_approver: z.boolean(), require_task: z.boolean(),
  require_work_order: z.boolean(), require_acceptance: z.boolean(),
  decision_sla_days: z.number().int().min(0).max(365),
  sample_rate_pct: z.number().int().min(0).max(100).optional(),
  min_pass_rate_pct: z.number().int().min(0).max(100).optional(),
  max_critical_failed: z.number().int().min(0).max(100).optional(),
  ai_draft_enabled: z.boolean(),
  notify_on_submit: z.boolean(), notify_on_decision: z.boolean(),
}).strict();
const fieldDef = z.object({
  key: code, label_en: z.string().trim().min(1).max(80), label_ar: z.string().trim().max(80),
  type: z.enum(['text', 'longtext', 'number', 'yesno', 'choice', 'check']), required: z.boolean(), options: z.array(z.string().trim().min(1).max(60)).max(20),
  photo: z.enum(['none', 'optional', 'required']).optional(),
  qc: qcDef.optional(),
}).strict().refine((f) => f.photo === undefined || f.photo === 'none' || f.type === 'check', { message: 'Only a check item takes a photo.', path: ['photo'] })
  .refine((f) => !f.qc || (f.type === 'check' && f.photo === 'required' && (f.required || f.qc.optional === true) && !(f.qc.optional && f.qc.severity === 'critical')),
    { message: 'A KCP/Smart QC control point is a check item with a mandatory photo; only a non-critical point may be optional.', path: ['qc'] });
const formDef = z.object({
  code, name_en: z.string().trim().min(1).max(80), name_ar: z.string().trim().max(80), enabled: z.boolean(), signature: z.boolean(), fields: z.array(fieldDef).max(30), quality: qualityDef.optional(),
}).strict();
const putBody = z.object({ forms: z.array(formDef).max(20), reason: z.string().trim().min(3).max(1000) }).strict();

const uuid = z.string().uuid();
const submitBody = z.object({
  client_id: uuid, form_code: code, answers: z.record(z.string(), z.unknown()),
  signature: z.string().max(300000).regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/).nullable().optional(),
  signer_name: z.string().trim().min(1).max(120).nullable().optional(),
  captured_at: z.string().datetime({ offset: true }),
  photos: z.record(code, z.string().max(400000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/)).optional(),
  links: z.object({
    task_id: uuid.nullable().optional(), work_order_ref: z.string().trim().min(1).max(80).nullable().optional(),
    acceptance_record_id: uuid.nullable().optional(),
    rework_of_submission_id: uuid.nullable().optional(),
  }).strict().optional(),
}).strict();

interface FieldFormField { key: string; label_en: string; label_ar: string; type: 'text' | 'longtext' | 'number' | 'yesno' | 'choice' | 'check'; required: boolean; options: string[]; photo?: 'none' | 'optional' | 'required'; qc?: QcPointSetting }
export interface FieldForm { code: string; name_en: string; name_ar: string; enabled: boolean; signature: boolean; fields: FieldFormField[]; quality?: QcFormSettings }
/** A form whose last control point was removed keeps its quality settings
 *  but switched off: enabled quality with no point is not a saveable state
 *  (qc_no_control_points) and must never trap the settings editor, which
 *  shows the section again as soon as a point (or the section) exists.
 *  Fields are plain objects here, not `{ qc?: unknown }`: most fields omit
 *  `qc` entirely, and that weak type would reject a field shape carrying no
 *  `qc` property at all instead of treating it as "no control point". */
export function withoutOrphanQuality<T extends { fields: readonly object[]; quality?: { enabled: boolean } }>(forms: T[]): T[] {
  return forms.map((f) => (f.quality && !f.fields.some((x) => 'qc' in x && x.qc)
    ? { ...f, quality: { ...f.quality, enabled: false } } as T : f));
}

export interface FieldFormsDto {
  forms: FieldForm[]; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

/** The answers against the form kind, through the one template/form engine (migration 10900) plus the KCP/Smart QC point rules (ISDP-05): a check item validates as yes/no, an optional QC point may be left unanswered, and measurement/comment companions are checked here. */
export function checkAnswers(form: FieldForm, answers: Record<string, unknown>): { path: string; code: string; message: string }[] {
  const errs: { path: string; code: string; message: string }[] = [];
  const plain: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(answers)) {
    if (form.fields.some((f) => f.qc && (k === `${f.key}__measurement` || k === `${f.key}__comment`))) continue;
    plain[k] = v;
  }
  const adapted = {
    ...form,
    fields: form.fields.map((f) => ({
      key: f.key, label_en: f.label_en, label_ar: f.label_ar,
      type: (f.type === 'check' ? 'yesno' : f.type) as 'text' | 'longtext' | 'number' | 'yesno' | 'choice',
      required: f.qc?.optional ? false : f.required,
      options: f.options,
    })),
  };
  errs.push(...validateAnswers(fieldFormToTemplateDef(adapted).fields, plain));
  // A required plain check item must be ticked: adapted to yes/no above, an
  // unticked false would otherwise read as an answered "no". A QC point is
  // the opposite: false is its answered fail (handled in the loop below).
  for (const f of form.fields) {
    if (f.type === 'check' && !f.qc && f.required && answers[f.key] === false) {
      errs.push({ path: `/answers/${f.key}`, code: 'required', message: 'Required.' });
    }
  }
  for (const f of form.fields) {
    if (!f.qc) continue;
    const mv = answers[`${f.key}__measurement`];
    if (mv !== undefined && mv !== null && (typeof mv !== 'number' || !Number.isFinite(mv))) {
      errs.push({ path: `/answers/${f.key}__measurement`, code: 'invalid', message: 'A measurement number.' });
    }
    const cv = answers[`${f.key}__comment`];
    if (cv !== undefined && cv !== null && (typeof cv !== 'string' || cv.length > 1000)) {
      errs.push({ path: `/answers/${f.key}__comment`, code: 'invalid', message: 'A comment up to 1000 characters.' });
    }
    const v = answers[f.key];
    if (f.type === 'check' && f.required && !f.qc.optional && v !== true && v !== false) {
      if (!errs.some((e) => e.path === `/answers/${f.key}`)) errs.push({ path: `/answers/${f.key}`, code: 'required', message: 'Required.' });
    }
  }
  return errs;
}

/** The photos against the form kind: a key must be a check item that takes a photo; a ticked item whose photo is required needs one. */
export function checkPhotos(form: FieldForm, answers: Record<string, unknown>, photos: Record<string, string>): { path: string; code: string; message: string }[] {
  const errs: { path: string; code: string; message: string }[] = [];
  const items = new Map(form.fields.filter((f) => f.type === 'check').map((f) => [f.key, f.photo ?? 'none'] as const));
  for (const k of Object.keys(photos)) if ((items.get(k) ?? 'none') === 'none') errs.push({ path: `/photos/${k}`, code: 'invalid', message: 'This item takes no photo.' });
  for (const [k, mode] of items) if (mode === 'required' && answers[k] === true && !photos[k]) errs.push({ path: `/photos/${k}`, code: 'required', message: 'This ticked item needs a photo.' });
  // ISDP-05: an answered KCP/Smart QC control point needs its photo, pass or
  // fail; an optional point left unanswered needs none.
  for (const f of form.fields.filter(isQcPoint)) {
    if (typeof answers[f.key] === 'boolean' && !photos[f.key] && answers[f.key] !== true) {
      errs.push({ path: `/photos/${f.key}`, code: 'required', message: 'Every answered control point needs a photo.' });
    }
  }
  return errs;
}

/**
 * Offline field forms (migration 1496, contract 0.15.1496). The kinds are an admin setting; a filled form is one row (answers, the signature drawn on the device, the signer),
 * sent from the Field outbox with its action id as client_id, so a replay never writes twice. Rights: reading the kinds is for every signed-in user; filling and reading the
 * forms of a site needs the view right on the site's region (checked in the database).
 */
@Injectable()
export class FieldFormsService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
    return rows[0]!.r;
  }

  get(): Promise<FieldFormsDto> {
    return this.one(Prisma.sql`SELECT field_forms_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<FieldFormsDto> {
    const { reason, ...parsed } = parse(putBody, raw);
    const body = { forms: withoutOrphanQuality(parsed.forms) };
    for (const form of body.forms) {
      const settings = qcFormSettings(form.quality);
      if (form.quality || form.fields.some((f) => f.qc)) {
        const errs = qcTemplateErrors(form.fields, settings);
        if (errs.length) throw problems.validation(errs.map((e) => ({ path: '/forms', code: e, message: e })));
      }
    }
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_set_field_forms(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  async submit(siteId: string, raw: unknown): Promise<{ id: string; replayed: boolean; submitted_at: string }> {
    if (!uuid.safeParse(siteId).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'A site id.' }]);
    const b = parse(submitBody, raw);
    const cfg = await this.get();
    const form = cfg.forms.find((f) => f.code === b.form_code);
    if (!form || !form.enabled) throw problems.validation([{ path: '/form_code', code: 'unknown_form', message: 'This form is not available.' }]);
    const photos = b.photos ?? {};
    const errs = [...checkAnswers(form, b.answers), ...checkPhotos(form, b.answers, photos)];
    const qcSettings = qcFormSettings(form.quality);
    const hasQc = form.fields.some(isQcPoint);
    if (hasQc) {
      if (!qcSettings.enabled) errs.push({ path: '/form_code', code: 'qc_disabled', message: 'Quality control points are disabled for this form.' });
      // Same sampling as the database door (one bucket hash); an answered
      // point is always inspected, so a failure is never sampled away.
      const ev = evaluateQc(form.fields, b.answers, Object.keys(photos), qcSettings, b.client_id);
      for (const e of ev.errors) errs.push({ path: '/answers', code: e, message: e });
      for (const e of qcLinkErrors(qcSettings, b.links ?? {})) errs.push({ path: '/links', code: e, message: e });
    }
    if (form.signature && (!b.signature || !b.signer_name)) errs.push({ path: '/signature', code: 'required', message: 'This form needs the signer name and a signature.' });
    if (!form.signature && b.signature) errs.push({ path: '/signature', code: 'invalid', message: 'This form takes no signature.' });
    // Magic bytes (file protection item 2): the data URL claims PNG; the decoded bytes must really be one.
    if (b.signature && !guardPngSignature(b.signature).ok) errs.push({ path: '/signature', code: 'invalid', message: 'The signature must be a PNG image.' });
    if (errs.length) throw problems.validation(errs);
    return this.one(Prisma.sql`SELECT field_form_submit(${siteId}::uuid, ${b.client_id}::uuid, ${b.form_code}::text, ${JSON.stringify(b.answers)}::jsonb, ${b.signature ?? null}::text,
      ${b.signer_name ?? null}::text, ${b.captured_at}::timestamptz, ${JSON.stringify(photos)}::jsonb, ${JSON.stringify(b.links ?? {})}::jsonb) AS r`);
  }

  async ofSite(siteId: string): Promise<{ items: unknown[] }> {
    if (!uuid.safeParse(siteId).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'A site id.' }]);
    return { items: await this.one<unknown[]>(Prisma.sql`SELECT field_forms_of_site(${siteId}::uuid) AS r`) };
  }

  async photo(id: string, key: string): Promise<{ photo: string }> {
    if (!uuid.safeParse(id).success || !code.safeParse(key).success) throw problems.validation([{ path: '/id', code: 'invalid', message: 'A form id and an item key.' }]);
    return { photo: await this.one<string>(Prisma.sql`SELECT field_form_photo(${id}::uuid, ${key}::text) AS r`) };
  }

  /** ISDP-05: the control points of one submission with their state, links and overall verdict. */
  async qcState(id: string): Promise<Record<string, unknown>> {
    if (!uuid.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid', message: 'A form id.' }]);
    const state = await this.one<Record<string, unknown>>(Prisma.sql`SELECT field_form_qc_state(${id}::uuid) AS r`);
    const points = (state.points ?? []) as Parameters<typeof qcOverall>[0];
    return { ...state, overall: qcOverall(points, qcFormSettings(state.quality)) };
  }

  /** ISDP-05: approve/reject one control point. The database door re-checks
   *  region, Quality approve right and executor/approver separation. */
  async qcDecide(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    if (!uuid.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid', message: 'A form id.' }]);
    const b = parse(z.object({
      field_key: code, decision: z.enum(['approve', 'reject', 'rework']),
      note: z.string().trim().min(1).max(1000).nullable().optional(),
      snag_id: uuid.nullable().optional(), ncr_record_id: uuid.nullable().optional(),
    }).strict(), raw);
    const state = await this.qcState(id);
    const points = (state.points ?? []) as { key: string; result: 'pass' | 'fail'; severity: 'critical' | 'major' | 'minor'; status: string }[];
    const point = points.find((p) => p.key === b.field_key);
    if (!point) throw problems.validation([{ path: '/field_key', code: 'unknown_field', message: 'Not a control point of this form.' }]);
    const errs = qcDecisionErrors({
      executor_id: String(state.executor_id ?? ''), approver_id: auth.user.id,
      point, decision: b.decision, note: b.note ?? null,
      settings: qcFormSettings(state.quality),
    });
    if (errs.length) throw problems.validation(errs.map((e) => ({ path: '/decision', code: e, message: e })));
    await this.one(Prisma.sql`SELECT field_form_qc_decide(${id}::uuid, ${b.field_key}::text, ${b.decision}::text,
      ${b.note ?? null}::text, ${b.snag_id ?? null}::uuid, ${b.ncr_record_id ?? null}::uuid) AS r`);
    return this.qcState(id);
  }

  /** ISDP-05: live dashboard/report aggregate for a site's control points. */
  async qcReport(siteId: string): Promise<Record<string, unknown>> {
    if (!uuid.safeParse(siteId).success) throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'A site id.' }]);
    const rows = await this.one<{ points: Parameters<typeof qcReport>[0] }>(
      Prisma.sql`SELECT field_form_qc_report(${siteId}::uuid) AS r`);
    // Each point carries its own pinned sla_days; qcReport delays per point.
    return { site_id: siteId, ...qcReport(rows.points ?? [], new Date().toISOString()), points: rows.points ?? [] };
  }

  /** ISDP-05: AI/Ask draft summary only; never a decision. */
  async qcAiDraft(id: string): Promise<{ draft: boolean; text: string }> {
    const state = await this.qcState(id);
    const settings = qcFormSettings(state.quality);
    const draft = qcAiDraft((state.points ?? []) as Parameters<typeof qcAiDraft>[0], settings.ai_draft_enabled);
    if (!draft) throw problems.validation([{ path: '/ai', code: 'qc_ai_draft_disabled', message: 'The AI draft is disabled for this form.' }]);
    return draft;
  }

  async signature(id: string): Promise<{ signature: string }> {
    if (!uuid.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid', message: 'A form id.' }]);
    return { signature: await this.one<string>(Prisma.sql`SELECT field_form_signature(${id}::uuid) AS r`) };
  }
}
