import { Injectable, StreamableFile } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { readExifDate } from '../documents/exif';
import { GeoService } from '../documents/geo.service';
import { formatAllowed, sniff } from '../documents/sniff';
import { newObjectKey, StorageService } from '../documents/storage.service';
import { FinanceControlsService } from '../finance-hub/finance-controls.service';
import { NotificationCenterService } from '../notifications/notification-center.service';
import { DbDoorService, runDbDoor } from '../platform/db-door';
import { Prisma } from '../generated/prisma/client';
import { EntityRelatedService } from '../relations/entity-related.service';
import {
  classifyRelated, dateProposalErrors, normalizePortalSettings, portalFeatureOn,
  portalRegisterErrors, relatedInScope, relatedKindVisible,
  type PortalRegisterKind, type PortalSettings, type PortalVisibleScope,
} from './portal.rules';

type Json = Record<string, unknown>;

const settingsBody = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean(), tasks_enabled: z.boolean(), date_proposals_enabled: z.boolean(),
  documents_enabled: z.boolean(), related_enabled: z.boolean(), offline_enabled: z.boolean(),
  signed_links_enabled: z.boolean(), notify_enabled: z.boolean(), require_gps_for_photos: z.boolean(),
  ipc_enabled: z.boolean(), rfi_enabled: z.boolean(), submittal_enabled: z.boolean(),
  signed_link_ttl_minutes: z.number().int().min(1).max(1440),
  max_tasks: z.number().int().min(1).max(2000),
}).strict();

const memberBody = z.object({
  user_id: z.string().uuid(), party_id: z.string().uuid(),
  role: z.enum(['member', 'company_admin']).default('member'),
  status: z.enum(['active', 'suspended']).default('active'),
}).strict();

const suspensionBody = z.object({
  suspended: z.boolean(), reason: z.string().trim().max(1000).nullable().optional(),
}).strict();

const decideBody = z.object({
  approve: z.boolean(), note: z.string().trim().max(1000).nullable().optional(),
}).strict();

const flushBody = z.object({
  actions: z.array(z.object({
    id: z.string().min(1).max(120), kind: z.string().min(1).max(80),
    po_ref: z.string().max(200).nullable().optional(),
  }).strict()).max(200),
}).strict();

export interface PortalMe {
  party_id: string; party_name: string; party_type: string; party_active: boolean;
  role: string; member_status: string; company_suspended: boolean;
  suspended_at: string | null; suspension_reason: string | null; portal_enabled: boolean;
}

/**
 * The contractors/vendors portal workspace (carrier 2, migration 12730): one
 * task workspace in the existing web app and the existing Android/iOS shell.
 * One sign-in, no internal/external selector: the account's binding
 * (external_portal_members, written by carrier 1 invitations or the admin
 * door here) routes it. Everything is off until Settings activation.
 * Isolation is the carrier 1 gate, applied in every door: company + a live
 * external_assignments row of this user + work actually started on the
 * task/PO/WO (portal_task_visible / portal_order_visible in 12730). Company
 * membership alone shows nothing. Actual/forecast proposals enter internal approval and never
 * touch baseline; documents go through the existing documents engine
 * (storage scan/quarantine, EXIF, media_geo GPS, versions, sha256); related
 * procurement records come from EntityRelated only, with the live 3-way match
 * of FinanceControls; signed links are re-checked at redemption, so a
 * suspension kills them; an offline flush is refused after suspension or a
 * PO/WO end. IPC is read from the Invoices register (invoice_kind IPC,
 * 999997) and RFI/submittal are registers of the existing register engine
 * (12733), each behind its own switch (off by default) and the same
 * company + visible-scope isolation.
 */
@Injectable()
export class PortalService {
  constructor(
    private readonly doorSvc: DbDoorService,
    private readonly access: AccessService,
    private readonly related: EntityRelatedService,
    private readonly finance: FinanceControlsService,
    private readonly storage: StorageService,
    private readonly geo: GeoService,
    private readonly notify: NotificationCenterService,
  ) {}

  private door<T>(sql: Prisma.Sql, fallback: T): Promise<T> {
    return runDbDoor(this.doorSvc.database(), 'portal_ws', sql, fallback);
  }

  async settings(): Promise<PortalSettings & { version: number; can_edit: boolean }> {
    const j = await this.door<Json>(Prisma.sql`SELECT contractors_portal_settings_json() AS r`, {});
    return { ...normalizePortalSettings(j), version: Number(j.version ?? 0), can_edit: j.can_edit === true };
  }

  async saveSettings(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...value } = parse(settingsBody, raw);
    await this.door(Prisma.sql`SELECT admin_save_setting('contractors_portal'::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify(value)}::jsonb, ${reason}::text, ${version}::int) AS r`, null);
    return this.settings();
  }

  /** The signed-in account's portal identity, or null for staff. Shells route on this. */
  async me(): Promise<PortalMe | null> {
    return this.door<PortalMe | null>(Prisma.sql`SELECT portal_me() AS r`, null);
  }

  async workspace(): Promise<Json> {
    const [me, settings] = await Promise.all([this.me(), this.settings()]);
    if (!me) throw problems.notFound();
    return { me, settings };
  }

  private async requireFeature(key: keyof PortalSettings, label: string): Promise<PortalSettings> {
    const s = await this.settings();
    if (!portalFeatureOn(s, key)) {
      throw new ProblemException(403, 'action_forbidden', { detail: `${label} is switched off (Settings > Contractors > Portal).` });
    }
    return s;
  }

  async tasks(): Promise<{ items: Json[] }> {
    await this.requireFeature('tasks_enabled', 'Portal tasks');
    const items = await this.door<Json[]>(Prisma.sql`SELECT portal_tasks() AS r`, []);
    return { items };
  }

  async proposeDates(taskId: string, raw: unknown): Promise<Json> {
    await this.requireFeature('date_proposals_enabled', 'Portal date proposals');
    if (!uuidSchema.safeParse(taskId).success) throw problems.notFound();
    const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const errs = dateProposalErrors(body);
    if (errs.length) throw problems.validation(errs);
    const clean = {
      actual_start: body.actual_start ?? null, actual_date: body.actual_date ?? null,
      forecast_start: body.forecast_start ?? null, forecast_date: body.forecast_date ?? null,
      note: typeof body.note === 'string' ? body.note.trim() || null : null,
    };
    const proposal = await this.door<Json>(
      Prisma.sql`SELECT portal_propose_dates(${taskId}::uuid, ${JSON.stringify(clean)}::jsonb) AS r`, {});
    await this.notifyApprovers(taskId, proposal);
    return proposal;
  }

  async myProposals(): Promise<{ items: Json[] }> {
    await this.requireFeature('date_proposals_enabled', 'Portal date proposals');
    return { items: await this.door<Json[]>(Prisma.sql`SELECT portal_my_proposals() AS r`, []) };
  }

  /**
   * Related procurement/records, from EntityRelated only, filtered to the
   * caller's visible scope (portal_visible_scope): only rows that are, or
   * link to, a task/PO/WO opened for this user by a live assignment with
   * work actually started. A same-company user with no such assignment
   * gets an empty list, never the company's records.
   */
  async relatedRecords(): Promise<Json> {
    const s = await this.settings();
    if (!portalFeatureOn(s, 'related_enabled') && !portalFeatureOn(s, 'ipc_enabled')
      && !portalFeatureOn(s, 'rfi_enabled') && !portalFeatureOn(s, 'submittal_enabled')) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Portal related records is switched off (Settings > Contractors > Portal).' });
    }
    const me = await this.me();
    if (!me || me.member_status !== 'active' || me.company_suspended || !me.party_active) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Your portal access is suspended.' });
    }
    const scope = await this.door<PortalVisibleScope>(
      Prisma.sql`SELECT portal_visible_scope() AS r`, { task_ids: [], order_ids: [] });
    const rows = portalFeatureOn(s, 'related_enabled')
      ? await this.related.relatedForParty(me.party_id) : [];
    const items = rows
      .map((r) => ({ ...r, kind: classifyRelated(r.group, r.register_key, r.record_type) }))
      .filter((r) => relatedKindVisible(r.kind, s) && relatedInScope(r, scope))
      // Linkage fields were for the scope filter only; they are not portal output.
      .map((r) => ({
        group: r.group, register_key: r.register_key, record_type: r.record_type,
        id: r.id, title: r.title, state: r.state, kind: r.kind,
      }));
    const poIds = items.filter((r) => r.kind === 'po_wo').map((r) => r.id);
    const match = await this.finance.portalMatch(poIds);
    const flags = new Map((match?.rows ?? []).map((r) => [r.order_id, r.flags]));
    const [ipc, rfi, submittal] = await Promise.all([
      this.portalRegisterItems('ipc', s),
      this.portalRegisterItems('rfi', s),
      this.portalRegisterItems('submittal', s),
    ]);
    return {
      items: items.map((r) => (r.kind === 'po_wo' ? { ...r, match_flags: flags.get(r.id) ?? [] } : r)),
      match: match ? { orders_checked: match.orders_checked, flagged: match.flagged, truncated: match.truncated } : null,
      ipc, rfi, submittal,
    };
  }

  /**
   * IPC/RFI/submittal rows of my company (12733): the DB door
   * portal_register_items applies the feature switch, the company isolation
   * (external_party_id = my party) and the visible scope (live assignment +
   * work actually started); off means available:false and no rows.
   */
  private async portalRegisterItems(
    kind: 'ipc' | PortalRegisterKind, s: PortalSettings,
  ): Promise<{ available: boolean; items: Json[] }> {
    const key = kind === 'ipc' ? 'ipc_enabled' : kind === 'rfi' ? 'rfi_enabled' : 'submittal_enabled';
    if (!portalFeatureOn(s, key)) return { available: false, items: [] };
    const items = await this.door<Json[]>(
      Prisma.sql`SELECT portal_register_items(${kind}::text) AS r`, []);
    return { available: true, items };
  }

  async registerItems(kind: 'ipc' | PortalRegisterKind): Promise<{ available: boolean; items: Json[] }> {
    const key = kind === 'ipc' ? 'ipc_enabled' : kind === 'rfi' ? 'rfi_enabled' : 'submittal_enabled';
    const label = kind === 'ipc' ? 'Portal IPC' : kind === 'rfi' ? 'Portal RFI' : 'Portal submittals';
    const s = await this.requireFeature(key, label);
    return this.portalRegisterItems(kind, s);
  }

  /** Submit an RFI/submittal into the existing register engine (12733). */
  async submitRegister(kind: PortalRegisterKind, raw: unknown): Promise<Json> {
    await this.requireFeature(kind === 'rfi' ? 'rfi_enabled' : 'submittal_enabled',
      kind === 'rfi' ? 'Portal RFI' : 'Portal submittals');
    const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const errs = portalRegisterErrors(kind, body);
    if (errs.length) throw problems.validation(errs);
    const clean: Record<string, unknown> = {};
    for (const k of ['title', 'question', 'discipline', 'description', 'spec_ref', 'revision',
      'procurement_record_id', 'task_id', 'site_id', 'due_date'] as const) {
      const v = body[k];
      if (typeof v === 'string' && v.trim() !== '') clean[k] = v.trim();
    }
    return this.door<Json>(
      Prisma.sql`SELECT portal_register_submit(${kind}::text, ${JSON.stringify(clean)}::jsonb) AS r`, {});
  }

  async taskDocuments(taskId: string): Promise<{ items: Json[] }> {
    await this.requireFeature('documents_enabled', 'Portal documents');
    if (!uuidSchema.safeParse(taskId).success) throw problems.notFound();
    return { items: await this.door<Json[]>(Prisma.sql`SELECT portal_task_documents(${taskId}::uuid) AS r`, []) };
  }

  /**
   * Upload into a slot of my company's task through the existing documents
   * engine: sniff/format/size as the internal upload, StorageService.put
   * scans with clamd before storing (pending_rescan stays quarantined and
   * undownloadable), EXIF capture date and media_geo GPS are recorded, and
   * portal_doc_attach writes the versioned document_files row with sha256.
   */
  async uploadDocument(
    taskId: string, slotId: string,
    file: { buffer: Buffer; originalname: string } | undefined,
    body: Record<string, unknown> | undefined,
  ): Promise<Json> {
    const s = await this.requireFeature('documents_enabled', 'Portal documents');
    if (!uuidSchema.safeParse(taskId).success || !uuidSchema.safeParse(slotId).success) throw problems.notFound();
    if (!file) throw problems.validation([{ path: '/file', code: 'required', message: 'Send the file as the multipart field "file".' }]);
    const slots = await this.door<Json[]>(Prisma.sql`SELECT portal_task_documents(${taskId}::uuid) AS r`, []);
    const slot = slots.find((x) => x.id === slotId);
    if (!slot) throw problems.notFound();
    const limit = Number(slot.max_size_mb ?? 20) * 1024 * 1024;
    if (file.buffer.length > limit) {
      throw new ProblemException(413, 'file_too_large', { detail: `The file is larger than the ${String(slot.max_size_mb)} MB this document allows.` });
    }
    const sn = sniff(file.buffer, file.originalname);
    if (!sn.ok) throw new ProblemException(422, 'file_rejected', { detail: sn.detail, extra: { reason: sn.reason } });
    const formats = Array.isArray(slot.formats) ? (slot.formats as string[]) : [];
    if (!formatAllowed(sn, formats)) {
      throw new ProblemException(422, 'file_rejected', { detail: `A ${sn.ext} file is not allowed here: use ${formats.join(', ')}.` });
    }
    const replaces = typeof body?.replaces_file_group_id === 'string' && body.replaces_file_group_id !== ''
      ? body.replaces_file_group_id : null;
    if (replaces !== null && !uuidSchema.safeParse(replaces).success) {
      throw problems.validation([{ path: '/replaces_file_group_id', code: 'invalid', message: 'Not a uuid.' }]);
    }
    const capture = sn.image && ['jpg', 'tiff', 'heic'].includes(sn.ext) ? readExifDate(file.buffer) : null;
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const key = newObjectKey('docs');
    await this.storage.store.put(key, file.buffer);
    let attached: Json;
    try {
      const meta = {
        storage_key: key, original_name: file.originalname.slice(0, 255) || 'file',
        stored_name: file.originalname.slice(0, 255) || 'file', mime_type: sn.mime, ext: sn.ext,
        size_bytes: file.buffer.length, sha256, replaces_file_group_id: replaces,
        capture_date: capture ? capture.toISOString() : null,
        unknown_capture_date: slot.kind === 'photo' && sn.image && capture === null,
      };
      attached = await this.door<Json>(
        Prisma.sql`SELECT portal_doc_attach(${slotId}::uuid, ${JSON.stringify(meta)}::jsonb) AS r`, {});
    } catch (e) {
      await this.storage.store.remove(key).catch(() => undefined);
      throw e;
    }
    if (sn.image) await this.geo.record('document_file', String(attached.file_id), file.buffer, sn.mime);
    if (s.require_gps_for_photos && slot.kind === 'photo' && sn.image) {
      const after = await this.door<Json[]>(Prisma.sql`SELECT portal_task_documents(${taskId}::uuid) AS r`, []);
      const mine = (after.find((x) => x.id === slotId)?.files as Json[] | undefined)
        ?.find((f) => f.id === attached.file_id);
      if (!mine?.gps) {
        return { ...attached, gps_missing: true, detail: 'Stored, but the photo carries no GPS point; the reviewer is told.' };
      }
    }
    return attached;
  }

  async issueDownloadLink(fileId: string): Promise<Json> {
    await this.requireFeature('signed_links_enabled', 'Portal signed links');
    if (!uuidSchema.safeParse(fileId).success) throw problems.notFound();
    const token = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    const r = await this.door<Json>(
      Prisma.sql`SELECT portal_issue_download_link(${fileId}::uuid, ${hash}::text) AS r`, {});
    return { ...r, path: `/portal/documents/download/${token}` };
  }

  /** Redemption re-checks suspension, expiry, revocation and scan state in the door. */
  async downloadByToken(token: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    await this.requireFeature('signed_links_enabled', 'Portal signed links');
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw problems.notFound();
    const hash = createHash('sha256').update(token).digest('hex');
    const r = await this.door<Json>(Prisma.sql`SELECT portal_redeem_download_link(${hash}::text) AS r`, {});
    const stream = await this.storage.store.get(String(r.storage_key));
    const name = String(r.original_name ?? 'file').replace(/["\r\n]/g, '_');
    return {
      file: new StreamableFile(stream),
      headers: {
        'Content-Type': String(r.mime_type ?? 'application/octet-stream'),
        'Content-Disposition': `attachment; filename="${name}"`,
        'X-Content-Sha256': String(r.sha256 ?? ''),
        'Cache-Control': 'private, no-store',
      },
    };
  }

  /** The mobile queue asks before flushing; refused actions stay queued as attention. */
  async flushCheck(raw: unknown): Promise<Json> {
    const b = parse(flushBody, raw);
    const results = [];
    for (const a of b.actions) {
      const r = await this.door<Json>(
        Prisma.sql`SELECT portal_flush_guard(${a.po_ref ?? null}::text) AS r`, { allowed: false, reason: 'portal_off' });
      results.push({ id: a.id, kind: a.kind, allowed: r.allowed === true, reason: r.reason ?? null, ended_on: r.ended_on ?? null });
    }
    return { results };
  }

  // ---------------------------------------------------------------- internal
  private async requireApprover(): Promise<void> {
    for (const m of ['contractors', 'procurement']) {
      const r = await this.access.regions(m, 'edit');
      if (r === null || r.length > 0) return;
    }
    throw new ProblemException(403, 'module_forbidden', { detail: 'You cannot approve portal date proposals.' });
  }

  async adminProposals(status: string | undefined): Promise<{ items: Json[] }> {
    await this.requireApprover();
    const st = status === undefined || status === '' ? 'pending' : status;
    if (!['pending', 'approved', 'rejected', 'withdrawn', 'all'].includes(st)) {
      throw problems.validation([{ path: '/status', code: 'invalid', message: 'Unknown status.' }]);
    }
    return { items: await this.door<Json[]>(
      Prisma.sql`SELECT portal_admin_proposals(${st === 'all' ? null : st}::text) AS r`, []) };
  }

  async decideProposal(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    await this.requireApprover();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(decideBody, raw);
    const r = await this.door<Json>(
      Prisma.sql`SELECT portal_decide_proposal(${id}::uuid, ${b.approve}::boolean, ${b.note ?? null}::text) AS r`, {});
    const s = await this.settings();
    if (s.notify_enabled && typeof r.proposed_by === 'string') {
      await this.notify.emit({
        event: b.approve ? 'portal_date_approved' : 'portal_date_rejected',
        entity: 'external_portal_date_proposal', entity_id: id,
        recipients: [r.proposed_by],
        title: b.approve ? 'Your proposed dates were approved' : 'Your proposed dates were rejected',
        body: b.note ?? null, link: '/portal',
      }).catch(() => 0);
    }
    void auth;
    return r;
  }

  async adminMembers(partyId: string | undefined): Promise<{ items: Json[] }> {
    await this.access.requireAdmin('settings', 'edit');
    if (partyId && !uuidSchema.safeParse(partyId).success) throw problems.notFound();
    return { items: await this.door<Json[]>(
      Prisma.sql`SELECT portal_admin_members(${partyId ?? null}::uuid) AS r`, []) };
  }

  async adminSetMember(raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(memberBody, raw);
    return this.door<Json>(Prisma.sql`SELECT portal_admin_set_member(${b.user_id}::uuid, ${b.party_id}::uuid, ${b.role}::text, ${b.status}::text) AS r`, {});
  }

  async adminSetSuspension(partyId: string, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    if (!uuidSchema.safeParse(partyId).success) throw problems.notFound();
    const b = parse(suspensionBody, raw);
    if (b.suspended && (b.reason ?? '').trim().length < 3) {
      throw problems.validation([{ path: '/reason', code: 'required', message: 'A suspension needs a reason.' }]);
    }
    return this.door<Json>(Prisma.sql`SELECT portal_admin_set_company_suspension(${partyId}::uuid, ${b.suspended}::boolean, ${b.reason ?? null}::text) AS r`, {});
  }

  private async notifyApprovers(taskId: string, proposal: Json): Promise<void> {
    const s = await this.settings();
    if (!s.notify_enabled) return;
    const rows = await this.doorSvc.queryRows<{ uid: string | null }[]>(Prisma.sql`
      SELECT ball_in_court_user_id::text AS uid FROM task_instances WHERE id = ${taskId}::uuid`);
    const uid = rows[0]?.uid;
    if (!uid || typeof proposal.id !== 'string') return;
    await this.notify.emit({
      event: 'portal_date_proposal', entity: 'external_portal_date_proposal', entity_id: proposal.id,
      recipients: [uid], title: 'A contractor proposed task dates', body: null,
      link: '/companies?tab=portal-proposals',
    }).catch(() => 0);
  }
}
