import { randomUUID } from 'node:crypto';
import { Injectable, StreamableFile } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbDoorService } from "../platform/db-door";
import { HARD_MAX_BYTES } from '../documents/documents.service';
import { sha256Hex } from '../config/file-crypto';
import { attachmentHeader } from '../documents/naming';
import { StorageService } from '../documents/storage.service';
import { certificatePdf, isPdf, stampPdf, type StampInfo } from './stamp';
import { KEY_PURPOSE_STATUSES, TRUST_EVENTS, verifyFrozenCopy } from './trust';

const putSettings = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
    steps: z.union([z.literal(1), z.literal(2)]),
    corner: z.enum(['bottom_right', 'bottom_left']),
    page: z.enum(['first', 'last']),
  })
  .strict();
const signBody = z
  .object({
    doc_kind: z.enum(['file', 'generated']), doc_ref: z.string().uuid(), level: z.union([z.literal(1), z.literal(2)]),
    expires_at: z.string().datetime({ offset: true }).optional(),
    supersedes_id: z.string().uuid().optional(),
  })
  .strict();
const revokeBody = z.object({ signoff_id: z.string().uuid(), reason: z.string().trim().min(3).max(1000) }).strict();
const lifecycleBody = z.object({ signoff_id: z.string().uuid(), event: z.enum(['void', 'supersede', 'expire']), replacement_id: z.string().uuid().optional(), reason: z.string().trim().min(3).max(1000) }).strict()
  .refine((b) => (b.event === 'supersede') === (b.replacement_id !== undefined), { message: 'supersede needs replacement_id; void/expire do not take one' });
const policyBody = z.object({
  entity_key: z.string().trim().min(1).max(200).nullable().optional(), project_key: z.string().trim().min(1).max(200).nullable().optional(),
  doc_type_code: z.string().trim().min(1).max(200).nullable().optional(), role_code: z.string().trim().min(1).max(200).nullable().optional(),
  assurance: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  requirement: z.enum(['mandatory', 'optional', 'conditional']),
  enabled: z.boolean(), allow_exception: z.boolean(), allow_override: z.boolean(),
  exception_max_days: z.number().int().min(1).max(365), second_approver_required: z.boolean(),
  settings: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(1000),
}).strict();
const exceptionScope = z.object({
  entity_key: z.string().trim().min(1).max(200).nullable().optional(), project_key: z.string().trim().min(1).max(200).nullable().optional(),
  doc_type_code: z.string().trim().min(1).max(200).nullable().optional(), role_code: z.string().trim().min(1).max(200).nullable().optional(),
}).strict();
const exceptionBody = z.union([
  z.object({
    kind: z.enum(['exception', 'override']), doc_kind: z.enum(['file', 'generated']).optional(), doc_ref: z.string().uuid().optional(),
    scope: exceptionScope.optional(), second_approver_id: z.string().uuid().optional(),
    expires_at: z.string().datetime({ offset: true }), reason: z.string().trim().min(3).max(1000),
  }).strict().refine((b) => (b.doc_kind === undefined) === (b.doc_ref === undefined), { message: 'doc_kind and doc_ref come together' })
    .refine((b) => b.doc_ref !== undefined || Object.values(b.scope ?? {}).some((v) => v), { message: 'name a document or at least one scope key' }),
  z.object({
    action: z.enum(['approve', 'reject']), exception_id: z.string().uuid(),
    reason: z.string().trim().min(3).max(1000),
  }).strict(),
]);

interface SettingJson {
  enabled: boolean;
  steps: number;
  corner: 'bottom_right' | 'bottom_left';
  page: 'first' | 'last';
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

interface DocInfo {
  site_id: string;
  region_id: number;
  task_id: string | null;
  module: string;
  mime: string;
  sha256: string;
  title: string;
  storage_key: string | null;
}

interface SignoffRow {
  id: string;
  event: 'sign' | 'revoke' | 'void' | 'supersede' | 'expire';
  assurance: number;
  frozen_sha256: string | null;
  target_id: string | null;
  policy_source: Record<string, unknown>;
  state: string;
  level: number;
  revokes_id: string | null;
  signer_id: string;
  signer_name: string;
  signer_employee_id: string | null;
  reason: string | null;
  copy_kind: 'stamped' | 'certificate' | null;
  copy_key: string | null;
  expires_at: Date | null;
  created_at: Date;
}

const ROWS = Prisma.sql`
  SELECT s.id::text AS id, s.event::text AS event, s.level, s.revokes_id::text AS revokes_id, s.signer_id::text AS signer_id,
    s.signer_name, s.signer_employee_id, s.reason, s.copy_kind, s.copy_key::text AS copy_key, s.created_at,
    s.assurance, s.frozen_sha256, s.target_id::text AS target_id, s.policy_source, s.expires_at,
    CASE WHEN s.event = 'sign' THEN trust_signoff_state(s.id) ELSE s.event END AS state
  FROM document_signoffs s`;

const readAll = async (stream: AsyncIterable<unknown>): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
};

/**
 * ENG-15 (migration 1453, contract 0.15.1453): electronic sign-off of a document, with a stamp on a COPY of the file (the original
 * is never touched) or, for anything that is not a PDF, a one-page PDF certificate beside it. A draft: the Settings switch is off
 * and while it is off nobody signs and the screens show nothing. The database decides everything (document_signoffs_guard: enabled,
 * step-up, the sign_documents right of the document's module and region, the level order, the session as the signer; the table is
 * insert-only). This service resolves the document, builds the copy and passes the calls through. Photos are refused.
 */
@Injectable()
export class SignoffService {
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly storage: StorageService,
  ) {}

  private async setting(): Promise<SettingJson> {
    const r = await this.door.queryRows<{ j: SettingJson }[]>(Prisma.sql`SELECT signoff_settings_json() AS j`);
    return r[0]!.j;
  }

  /** The document to sign, exactly as signoff_doc (1453) resolves it: a current, not withdrawn file or a generated document of the archive, in a region the caller sees. */
  private async doc(kind: string, ref: string): Promise<DocInfo> {
    if (kind === 'file') {
      const rows = await this.door.queryRows<
        { storage_key: string; mime_type: string; sha256: string; original_name: string; site_id: string; region_id: number; task_id: string | null; register_key: string | null }[]
      >(Prisma.sql`
        SELECT f.storage_key, f.mime_type, f.sha256, f.original_name, s.site_id::text AS site_id, s.region_id, s.task_id::text AS task_id, s.register_key
        FROM document_files f JOIN document_slots s ON s.id = f.slot_id
        WHERE f.id = ${ref}::uuid AND f.is_current AND f.withdrawn_at IS NULL AND app_region_check(s.region_id)`);
      const r = rows[0];
      if (!r) throw problems.notFound('The document does not exist or cannot be signed.');
      let module = 'sites.documents';
      if (r.register_key) {
        const m = await this.door.queryRows<{ module_key: string }[]>(Prisma.sql`SELECT module_key FROM register_definitions WHERE register_key = ${r.register_key}`);
        module = m[0]?.module_key ?? 'registers';
      }
      return { site_id: r.site_id, region_id: r.region_id, task_id: r.task_id, module, mime: r.mime_type, sha256: r.sha256, title: r.original_name, storage_key: r.storage_key };
    }
    const rows = await this.door.queryRows<{ site_id: string; region_id: number; task_id: string; number: string; sha256: string }[]>(Prisma.sql`
      SELECT g.site_id::text AS site_id, g.region_id, g.task_id::text AS task_id, g.number,
        coalesce(g.sha256, encode(sha256(convert_to(coalesce(g.html, g.data::text), 'UTF8')), 'hex')) AS sha256
      FROM library_generated_docs g WHERE g.id = ${ref}::uuid AND g.status = 'generated' AND app_region_check(g.region_id)`);
    const r = rows[0];
    if (!r) throw problems.notFound('The document does not exist or cannot be signed.');
    return { site_id: r.site_id, region_id: r.region_id, task_id: r.task_id, module: 'library.archive', mime: 'text/html', sha256: r.sha256, title: r.number, storage_key: null };
  }

  /** The grid right sign_documents of the document's module, region-scoped (System Admin and all-region grants count). */
  private async maySign(module: string, regionId: number): Promise<boolean> {
    const r = await this.access.regions(module, 'sign_documents');
    return r === null || r.includes(regionId);
  }

  /** The sign-off levels the document needs: the setting, capped by the approval levels of its task (1453, "the task approval levels"). */
  private async stepsNeeded(s: SettingJson, taskId: string | null): Promise<number> {
    if (!taskId) return s.steps;
    const r = await this.door.queryRows<{ n: number | null }[]>(Prisma.sql`SELECT wf_task_levels(${taskId}::uuid) AS n`);
    return r[0]?.n == null ? s.steps : Math.min(s.steps, Math.max(r[0].n, 1));
  }

  private async rowsOf(kind: string, ref: string): Promise<SignoffRow[]> {
    return this.door.queryRows<SignoffRow[]>(Prisma.sql`${ROWS} WHERE s.doc_kind = ${kind} AND s.doc_ref = ${ref}::uuid ORDER BY s.created_at, s.id`);
  }

  /** The active sign-off of one level (not revoked), latest first. */
  private async activeSignoff(kind: string, ref: string, level: number): Promise<SignoffRow | undefined> {
    const rows = await this.door.queryRows<SignoffRow[]>(Prisma.sql`
      ${ROWS} WHERE s.doc_kind = ${kind} AND s.doc_ref = ${ref}::uuid AND s.event = 'sign' AND s.level = ${level}
        AND trust_signoff_state(s.id) = 'active'
      ORDER BY s.created_at DESC, s.id DESC LIMIT 1`);
    return rows[0];
  }

  // ----------------------------------------------------------------------------------------------------------------- settings

  /** GET /signoff-settings: every signed-in user reads whether sign-off is on (the screens hide it while off). */
  async publicView() {
    const s = await this.setting();
    return { enabled: s.enabled, steps: s.steps };
  }

  private async dto(j: SettingJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.door.queryRows<{ display_name: string }[]>(Prisma.sql`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '' };
    }
    return { enabled: j.enabled, steps: j.steps, corner: j.corner, page: j.page, version: j.version, updated_at: j.updated_at, updated_by };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin sets the document sign-off.' });
  }

  async getSettings() {
    await this.requireSystemAdmin();
    return this.dto(await this.setting());
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const r = await this.door.queryRows<{ j: SettingJson }[]>(Prisma.sql`
      SELECT admin_save_signoff_settings(${JSON.stringify({ enabled: b.enabled, steps: b.steps, corner: b.corner, page: b.page })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  // ----------------------------------------------------------------------------------------------------------------- sign-offs of one document

  /** GET /documents/signoffs?kind=&ref=: the sign-off rows of one document and what the caller may do next. */
  async list(auth: AuthContext, kind: string | undefined, ref: string | undefined) {
    const s = await this.setting();
    if (!s.enabled) return { enabled: false };
    if (kind !== 'file' && kind !== 'generated') throw problems.validation([{ path: '/kind', code: 'invalid', message: 'file or generated.' }]);
    if (!ref || !uuidSchema.safeParse(ref).success) throw problems.validation([{ path: '/ref', code: 'invalid', message: 'ref is a uuid.' }]);
    // A document that can no longer be signed (an older or withdrawn version, a voided document) is still listed, read-only, when the caller can see it:
    // its sign-offs stay readable and revocable (`current: false`, nothing to sign). A document the caller cannot see is a 404 as before.
    let d: DocInfo | null = null;
    try {
      d = await this.doc(kind, ref);
    } catch (e) {
      if (!(e instanceof ProblemException) || e.getStatus() !== 404) throw e;
      const v = await this.door.queryRows<{ v: boolean }[]>(Prisma.sql`SELECT signoff_doc_visible(${kind}::text, ${ref}::uuid) AS v`);
      if (!v[0]?.v) throw e;
    }
    const steps = d ? await this.stepsNeeded(s, d.task_id) : s.steps;
    const rows = await this.rowsOf(kind, ref);
    const revoked = new Set(rows.filter((r) => r.event !== 'sign').map((r) => (r.target_id ?? r.revokes_id) as string));
    const active = rows.filter((r) => r.event === 'sign' && r.state === 'active');
    const activeL1 = active.find((r) => r.level === 1);
    const activeL2 = active.find((r) => r.level === 2);
    const me = auth.user.id;
    const canSign = d ? await this.maySign(d.module, d.region_id) : false;
    const next = !activeL1 ? 1 : steps >= 2 && !activeL2 && activeL1.signer_id !== me ? 2 : null;
    const isAdmin = await this.access.isSystemAdmin();
    return {
      enabled: true,
      steps,
      can_sign: canSign,
      current: d !== null,
      next_level: d && canSign && d.mime.startsWith('image/') === false ? next : null,
      signoffs: rows.map((r) => ({
        id: r.id,
        event: r.event,
        level: r.level,
        revokes_id: r.revokes_id,
        signer_name: r.signer_name,
        signer_employee_id: r.signer_employee_id,
        reason: r.reason,
        copy_kind: r.copy_kind,
        created_at: r.created_at,
        revoked: revoked.has(r.id),
        assurance: r.assurance, frozen_sha256: r.frozen_sha256, target_id: r.target_id, policy_source: r.policy_source, state: r.state, expires_at: r.expires_at,
        may_revoke: r.event === 'sign' && r.state === 'active' && (r.signer_id === me || isAdmin) && !(r.level === 1 && activeL2),
      })),
    };
  }

  /** POST /documents/signoffs: sign one level. The copy (a stamped COPY of the PDF, or a certificate beside another type) is stored first; the row names it. */
  async sign(auth: AuthContext, raw: unknown) {
    const b = parse(signBody, raw);
    const s = await this.setting();
    if (!s.enabled) throw new ProblemException(409, 'feature_off', { detail: 'Document sign-off is switched off in Settings.' });
    await this.stepUp.require(auth);
    const d = await this.doc(b.doc_kind, b.doc_ref);
    if (d.mime.startsWith('image/')) throw problems.validation([{ path: '/doc_ref', code: 'not_supported', message: 'A photo is not signed.' }]);
    if (!(await this.maySign(d.module, d.region_id))) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'You do not hold the sign-off right for this region.' });
    }
    // The base of the copy: level 1 signs the original (the archive certificate needs no bytes), level 2 signs the level-1 copy.
    let base: Buffer | null = null;
    if (b.level === 2) {
      const l1 = await this.activeSignoff(b.doc_kind, b.doc_ref, 1);
      if (!l1) throw new ProblemException(409, 'invalid_transition', { detail: 'Level 1 signs first.' });
      if (l1.signer_id === auth.user.id) throw new ProblemException(409, 'invalid_transition', { detail: 'Level 2 is signed by another person.' });
      base = await readAll(await this.storage.store.get(l1.copy_key as string));
    } else if (d.storage_key) {
      base = await readAll(await this.storage.store.get(d.storage_key));
    }
    if (base && base.length > HARD_MAX_BYTES) {
      throw new ProblemException(413, 'file_too_large', { detail: 'The file is too large to stamp.', extra: { max_size_mb: Math.floor(HARD_MAX_BYTES / 1024 / 1024) } });
    }
    // Freeze before signing (item 3): the bytes about to be stamped must be the recorded source, hash for hash.
    if (b.level === 1 && base && sha256Hex(base) !== d.sha256) {
      throw new ProblemException(409, 'invalid_transition', { detail: 'The source file changed since it was recorded; refresh and sign the current frozen copy.' });
    }
    const info: StampInfo = { level: b.level, name: auth.user.displayName, employeeId: auth.user.employeeId, at: new Date(), sourceSha256: d.sha256 };
    let copy: Buffer;
    let copyKind: 'stamped' | 'certificate';
    if (base && isPdf(base)) {
      try {
        copy = await stampPdf(base, info, { corner: s.corner, page: s.page });
        copyKind = 'stamped';
      } catch {
        copy = await this.certificate(b.doc_kind, b.doc_ref, d, info);
        copyKind = 'certificate';
      }
    } else {
      copy = await this.certificate(b.doc_kind, b.doc_ref, d, info);
      copyKind = 'certificate';
    }
    const key = `signoff/${randomUUID()}`;
    await this.storage.store.put(key, copy);
    try {
      const rows = await this.door.queryRows<{ id: string }[]>(Prisma.sql`
        INSERT INTO document_signoffs (event, doc_kind, doc_ref, level, copy_key, copy_sha256, copy_kind, copy_size, assurance, frozen_sha256, expires_at, replacement_id)
        VALUES ('sign', ${b.doc_kind}, ${b.doc_ref}::uuid, ${b.level}, ${key}, ${sha256Hex(copy)}, ${copyKind}, ${copy.length},
          1, ${d.sha256}, ${b.expires_at ?? null}::timestamptz, ${b.supersedes_id ?? null}::uuid)
        RETURNING id::text AS id`);
      return await this.one(rows[0]!.id);
    } catch (e) {
      await this.storage.store.remove(key).catch(() => undefined); // the row refused: the copy does not stay behind
      throw e;
    }
  }

  /** A one-page certificate: the active sign-offs, then the new one. */
  private async certificate(kind: string, ref: string, d: DocInfo, info: StampInfo): Promise<Buffer> {
    const rows = await this.rowsOf(kind, ref);
    const revoked = new Set(rows.filter((r) => r.event !== 'sign').map((r) => (r.target_id ?? r.revokes_id) as string));
    const active = rows.filter((r) => r.event === 'sign' && r.state === 'active');
    return certificatePdf({
      title: d.title,
      kind,
      sourceSha256: d.sha256,
      sign: [
        ...active.map((r) => ({ level: r.level, name: r.signer_name, employeeId: r.signer_employee_id, at: r.created_at, sourceSha256: d.sha256 })),
        info,
      ],
      generatedAt: info.at,
    });
  }

  /** POST /documents/signoffs/revocations: a revoke is a new row that points at the sign-off it revokes (the table is insert-only). */
  async revoke(auth: AuthContext, raw: unknown) {
    const b = parse(revokeBody, raw);
    const s = await this.setting();
    if (!s.enabled) throw new ProblemException(409, 'feature_off', { detail: 'Document sign-off is switched off in Settings.' });
    await this.stepUp.require(auth);
    const t = await this.door.queryRows<{ id: string; doc_kind: string; doc_ref: string }[]>(Prisma.sql`
      SELECT id::text AS id, doc_kind, doc_ref::text AS doc_ref FROM document_signoffs WHERE id = ${b.signoff_id}::uuid AND event = 'sign'`);
    if (!t[0]) throw problems.notFound('The sign-off does not exist.');
    const rows = await this.door.queryRows<{ id: string }[]>(Prisma.sql`
      INSERT INTO document_signoffs (event, doc_kind, doc_ref, level, revokes_id, reason)
      VALUES ('revoke', ${t[0].doc_kind}, ${t[0].doc_ref}::uuid, 1, ${b.signoff_id}::uuid, ${b.reason})
      RETURNING id::text AS id`);
    return this.one(rows[0]!.id);
  }

  /** GET /documents/signoffs/{id}/copy: the stamped copy or the certificate (a PDF). The row's region rule decides who reads it. */
  async copy(id: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const rows = await this.door.queryRows<{ id: string; copy_key: string | null; copy_size: string | null }[]>(Prisma.sql`
      SELECT id::text AS id, copy_key, copy_size::text AS copy_size FROM document_signoffs WHERE id = ${id}::uuid`);
    const r = rows[0];
    if (!r?.copy_key) throw problems.notFound('The signed copy does not exist or is not visible to you.');
    const stream = await this.storage.store.get(r.copy_key);
    return {
      file: new StreamableFile(stream, { type: 'application/pdf', disposition: attachmentHeader(`signoff-${r.id.slice(0, 8)}.pdf`), length: Number(r.copy_size ?? 0) }),
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    };
  }

  private async one(id: string) {
    const rows = await this.door.queryRows<SignoffRow[]>(Prisma.sql`${ROWS} WHERE s.id = ${id}::uuid`);
    const r = rows[0];
    if (!r) throw problems.notFound();
    return {
      id: r.id,
      event: r.event,
      level: r.level,
      revokes_id: r.revokes_id,
      signer_name: r.signer_name,
      signer_employee_id: r.signer_employee_id,
      reason: r.reason,
      copy_kind: r.copy_kind,
      created_at: r.created_at,
      assurance: r.assurance, frozen_sha256: r.frozen_sha256, target_id: r.target_id, policy_source: r.policy_source, state: r.state, expires_at: r.expires_at,
    };
  }

  // ---------------------------------------------------------------- trust core (12312)

  /** POST /documents/signoffs/lifecycle: void, supersede or expire — a new row, never erasure (item 5). */
  async lifecycle(auth: AuthContext, raw: unknown) {
    const b = parse(lifecycleBody, raw);
    const s = await this.setting();
    if (!s.enabled) throw new ProblemException(409, 'feature_off', { detail: 'Document sign-off is switched off in Settings.' });
    await this.stepUp.require(auth);
    const t = await this.door.queryRows<{ doc_kind: string; doc_ref: string }[]>(Prisma.sql`
      SELECT doc_kind, doc_ref::text AS doc_ref FROM document_signoffs WHERE id = ${b.signoff_id}::uuid AND event = 'sign'`);
    if (!t[0]) throw problems.notFound('The sign-off does not exist.');
    const rows = await this.door.queryRows<{ id: string }[]>(Prisma.sql`
      INSERT INTO document_signoffs (event, doc_kind, doc_ref, level, target_id, replacement_id, reason)
      VALUES (${b.event}, ${t[0].doc_kind}, ${t[0].doc_ref}::uuid, 1, ${b.signoff_id}::uuid, ${b.replacement_id ?? null}::uuid, ${b.reason})
      RETURNING id::text AS id`);
    return this.one(rows[0]!.id);
  }

  /** GET /documents/signoffs/{id}/verify: independent verification, read-only.
   * Re-hashes the stored copy server-side; a presented hash is compared with the
   * copy hash, never trusted. Nothing is recorded on a GET, so repeats cannot
   * flood the evidence chain or the notifications. */
  async verify(id: string, presented: string | undefined) {
    return this.verifyVerdict(id, presented);
  }

  /** POST /documents/signoffs/{id}/verify: the explicit recording door (step-up).
   * A failure becomes evidence once per sign-off and presented hash per day. */
  async recordVerification(auth: AuthContext, id: string, presented: string | undefined) {
    await this.stepUp.require(auth);
    const v = await this.verifyVerdict(id, presented);
    const rec = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT trust_record_verification(${id}::uuid, ${v.integrity_valid}::boolean, ${presented ?? null}::text) AS j`);
    return { ...v, record: rec[0]!.j };
  }

  private async verifyVerdict(id: string, presented: string | undefined) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    if (presented !== undefined && !/^[0-9a-fA-F]{64}$/.test(presented)) {
      throw problems.validation([{ path: '/presented_sha256', code: 'invalid', message: 'A SHA-256 hex digest.' }]);
    }
    const rows = await this.door.queryRows<{ doc_kind: string; doc_ref: string; copy_key: string | null; frozen_sha256: string | null; copy_sha256: string | null; assurance: number; state: string }[]>(Prisma.sql`
      SELECT doc_kind, doc_ref::text AS doc_ref, copy_key, frozen_sha256, copy_sha256, assurance, trust_signoff_state(id) AS state
      FROM document_signoffs WHERE id = ${id}::uuid AND event = 'sign'`);
    const r = rows[0];
    if (!r) throw problems.notFound('The sign-off does not exist or is not visible to you.');
    const presentedHash = presented?.toLowerCase() ?? null;
    let storedCopyValid: boolean | null = null;
    if (r.copy_key) {
      const bytes = await readAll(await this.storage.store.get(r.copy_key));
      storedCopyValid = verifyFrozenCopy(bytes, r.copy_sha256 ?? '').ok;
    }
    const presentedMatches = presentedHash === null ? null : presentedHash === (r.copy_sha256 ?? '').toLowerCase();
    const integrityValid = storedCopyValid === true && presentedMatches !== false;
    const gate = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT trust_gate(${r.doc_kind}::text, ${r.doc_ref}::uuid, '{}'::jsonb, true) AS j`);
    const gateJ = gate[0]!.j;
    const chain = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT trust_verify_chain() AS j`);
    const valid = integrityValid && r.state === 'active' && gateJ.satisfied === true;
    const floor = Number((gateJ.policy as { assurance?: number } | undefined)?.assurance ?? 1);
    const reason = r.state !== 'active' ? `sign-off is ${r.state}; it does not inherit`
      : storedCopyValid !== true ? 'the stored signed copy does not match its recorded SHA-256'
      : presentedMatches === false ? 'the presented copy does not match the signed copy SHA-256'
      : gateJ.satisfied !== true ? `trust gate: ${String(gateJ.reason)}`
      : 'the stored signed copy matches its recorded SHA-256 and the gate passes';
    return {
      server_proof: {
        valid, integrity_valid: integrityValid, state: r.state, assurance: r.assurance,
        frozen_sha256: r.frozen_sha256, copy_sha256: r.copy_sha256, presented_sha256: presentedHash,
        stored_copy_valid: storedCopyValid, presented_matches: presentedMatches,
        gate: gateJ, chain: chain[0]!.j, verified_at: new Date().toISOString(),
      },
      valid, integrity_valid: integrityValid,
      digitally_signed: valid && r.assurance >= 2 && r.assurance >= floor,
      state: r.state, assurance: r.assurance,
      frozen_sha256: r.frozen_sha256, copy_sha256: r.copy_sha256, presented_sha256: presentedHash,
      independent_rehash_valid: storedCopyValid, presented_matches: presentedMatches,
      gate: gateJ, reason,
    };
  }

  /** GET /settings/trust-policy: the effective scoped policy with its visible source, plus the event catalogue. */
  async trustPolicy(q: Record<string, string | undefined>) {
    const scope = { entity_key: q.organization ?? null, project_key: q.project ?? null, doc_type_code: q.document_type ?? null, role_code: q.role ?? null };
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT trust_resolve_policy(${JSON.stringify(scope)}::jsonb) AS j`);
    const activation = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT trust_settings_json() AS j`);
    const purposes = await this.door.queryRows<{ j: unknown }[]>(Prisma.sql`SELECT trust_key_purposes_list() AS j`);
    // Row-level security shows the caller only their own exceptions (parties/admin).
    const exceptions = await this.door.queryRows<Record<string, unknown>[]>(Prisma.sql`
      SELECT id::text AS id, kind, status, doc_kind, doc_ref::text AS doc_ref, scope, reason,
             requested_by::text AS requested_by, second_approver_id::text AS second_approver_id, expires_at
      FROM trust_exceptions WHERE status = 'pending' AND expires_at > now() ORDER BY created_at`);
    return { policy: rows[0]!.j, events: TRUST_EVENTS, key_purposes: purposes[0]!.j, activation: activation[0]?.j ?? null, exceptions };
  }

  /** PUT /settings/trust-policy: append a scoped policy row (System Admin, step-up, reason; old rows are never rewritten). */
  async putTrustPolicy(auth: AuthContext, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const b = parse(policyBody, raw);
    const { reason, ...policy } = b;
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT admin_save_trust_policy(${JSON.stringify(policy)}::jsonb, ${reason}::text) AS j`);
    return rows[0]!.j;
  }

  /** POST /settings/trust-policy/exceptions: grant a visible, bounded exception
   * (pending until the designated second approver decides), or that approver's
   * approve/reject decision. Authority is judged in SQL for both people. */
  async postTrustException(auth: AuthContext, raw: unknown) {
    await this.stepUp.require(auth);
    const b = parse(exceptionBody, raw);
    if ('action' in b) {
      const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
        SELECT trust_approve_exception(${b.exception_id}::uuid, ${b.action}::text, ${b.reason}::text) AS j`);
      return rows[0]!.j;
    }
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT trust_grant_exception(${JSON.stringify(b)}::jsonb) AS j`);
    return rows[0]!.j;
  }


  /**
   * Trust activation (quota 3, policy + server proof): the one admin door over
   * trust.settings — enter, activate/deactivate, test and wipe. Wipe restores
   * the inert defaults (public verification off, channels in-app only) through
   * the same audited door; evidence and policy history are never erased.
   */
  async saveTrustActivation(auth: AuthContext, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const b = parse(z.object({
      reason: z.string().trim().min(3).max(1000),
      version: z.number().int().min(0).optional(),
      enabled: z.boolean().default(false),
      evidence_retention_days: z.number().int().min(365).max(36500).default(3650),
      anchor_period_days: z.number().int().min(1).max(365).default(1),
      verify_public: z.boolean().default(false),
      exception_max_days: z.number().int().min(1).max(365).default(30),
      channels: z.object({ in_app: z.boolean().default(true), email: z.boolean().default(false) }).strict().default({ in_app: true, email: false }),
    }).strict(), raw);
    const { reason, version, ...config } = b;
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT admin_save_trust_settings(${JSON.stringify(config)}::jsonb, ${reason}::text, ${version ?? null}::int) AS j`);
    return { activation: rows[0]!.j };
  }
  async wipeTrustActivation(auth: AuthContext, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const inert = {
      enabled: false, evidence_retention_days: 3650, anchor_period_days: 1,
      verify_public: false, exception_max_days: 30, channels: { in_app: true, email: false },
    };
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT admin_save_trust_settings(${JSON.stringify(inert)}::jsonb, ${b.reason}::text, NULL::int) AS j`);
    return { activation: rows[0]!.j, wiped: true, deactivated: true };
  }
  /** POST /settings/trust-activation/anchor: anchor the verified evidence
   * chain head now (card 19). The period/retention come from the activation
   * settings; a broken chain is never anchored. Admin + step-up + reason. */
  async anchorTrustChain(auth: AuthContext, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const b = parse(z.object({
      reason: z.string().trim().min(3).max(1000),
      force: z.boolean().default(false),
    }).strict(), raw);
    const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT trust_anchor_chain(${b.force}::boolean) AS j`);
    return { anchor: rows[0]!.j, reason: b.reason };
  }
  /** Live test: chain verification + effective policy + activation state, server-side. */
  async testTrustActivation(auth: AuthContext) {
    await this.requireSystemAdmin();
    const chain = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT trust_verify_chain() AS j`);
    const policy = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT trust_resolve_policy('{}'::jsonb) AS j`);
    const activation = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT trust_settings_json() AS j`);
    const anchor = await this.door.queryRows<Record<string, unknown>[]>(Prisma.sql`
      SELECT seq::text AS seq, payload, created_at FROM trust_evidence_log
      WHERE event_type = 'chain_anchored' ORDER BY seq DESC LIMIT 1`);
    const chainOk = (chain[0]?.j as { ok?: unknown })?.ok === true;
    const enabled = (activation[0]?.j as { enabled?: unknown })?.enabled === true;
    return {
      ok: chainOk && enabled,
      checks: { chain: chainOk, activated: enabled, policy_resolved: policy[0]?.j != null },
      chain: chain[0]?.j ?? null, anchor: anchor[0] ?? null, policy: policy[0]?.j ?? null,
      activation: activation[0]?.j ?? null, tested_at: new Date().toISOString(),
    };
  }

  /** GET /documents/trust/key-purposes: the separated purpose register (item 1; no key material). */
  /** POST /documents/trust/key-purposes/status: admin changes a purpose status from the screen (activation audit). */
  async setKeyPurposeStatus(auth: AuthContext, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const b = parse(z.object({
      purpose: z.string().trim().min(1).max(80),
      status: z.enum(KEY_PURPOSE_STATUSES),
      reason: z.string().trim().min(3).max(500),
    }).strict(), raw);
    const rows = await this.door.queryRows<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_set_key_purpose_status(${b.purpose}::text, ${b.status}::text, ${b.reason}::text) AS j`);
    return rows[0]!.j;
  }

  async keyPurposes() {
    const rows = await this.door.queryRows<{ j: unknown }[]>(Prisma.sql`SELECT trust_key_purposes_list() AS j`);
    return { key_purposes: rows[0]!.j };
  }

  /** GET /documents/trust/evidence?kind=&ref=: the hash-chained evidence of one document plus whole-chain verification (item 18). */
  async evidence(kind: string | undefined, ref: string | undefined) {
    if (kind !== 'file' && kind !== 'generated') throw problems.validation([{ path: '/kind', code: 'invalid', message: 'file or generated.' }]);
    if (!ref || !uuidSchema.safeParse(ref).success) throw problems.validation([{ path: '/ref', code: 'invalid', message: 'ref is a uuid.' }]);
    const visible = await this.door.queryRows<{ v: boolean }[]>(Prisma.sql`SELECT signoff_doc_visible(${kind}::text, ${ref}::uuid) AS v`);
    if (!visible[0]?.v && !(await this.access.isSystemAdmin())) throw problems.notFound('The document does not exist or is not visible to you.');
    const rows = await this.door.queryRows<Record<string, unknown>[]>(Prisma.sql`
      SELECT seq::text AS seq, event_type, signoff_id::text AS signoff_id, actor_id::text AS actor_id,
        source_sha256, copy_sha256, prev_hash, entry_hash, payload, created_at
      FROM trust_evidence_log WHERE doc_kind = ${kind} AND doc_ref = ${ref}::uuid ORDER BY seq LIMIT 1000`);
    const chain = await this.door.queryRows<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT trust_verify_chain() AS j`);
    return { entries: rows, chain: chain[0]!.j };
  }
}
