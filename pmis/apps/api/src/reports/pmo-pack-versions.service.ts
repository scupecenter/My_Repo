import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { DbDoorService } from "../platform/db-door";
import { MasterExportService } from '../exports/master-export.service';
import { summarizePackDiff, type PackDiff } from './pmo-pack-versions.diff';
import { archiveQuerySchema, compareQuerySchema, listVersionsQuerySchema, recordPackVersionSchema, resendBodySchema } from './pmo-pack-versions.schema';

interface PackVersionRow {
  id: string;
  pack_key: string;
  version_no: number;
  as_of: string;
  scope: string;
  scope_ref: string | null;
  kind: string;
  format: string;
  owner_id: string | null;
  snapshot?: Record<string, unknown>;
  created_at: string;
}

/**
 * C1-9 (migration 10300): the version register and archive of scheduled PMO packs.
 * A scheduled pack run records one immutable version (number + as-of date + snapshot). Any two versions can be
 * compared, any past pack can be opened as it was and re-sent to the same recipients after their grants are
 * checked again. Reads need the dashboard view; recording a version and re-sending need the dashboard export
 * grant. Re-sending is the schedule owner or a System Admin only. The delivery log of the report schedules
 * (R1-1) does not exist on main yet; the archive reads this register and joins those rows when they land.
 */
@Injectable()
export class PackVersionsService {
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    private readonly exports: MasterExportService,
  ) {}

  private async audit(auth: AuthContext, action: string, entityId: string, after: Record<string, unknown>): Promise<void> {
    await this.door.execute(
      Prisma.sql`INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after) VALUES (${action}::text, 'pmo_pack_version'::text, ${entityId}::text, ${auth.user.id}::uuid, ${JSON.stringify(after)}::jsonb)`,
    );
  }

  private async settingBool(key: string, fallback: boolean): Promise<boolean> {
    const r = await this.door.queryRows<{ v: string | null }[]>(Prisma.sql`SELECT value #>> '{}' AS v FROM public.settings WHERE key = ${key}::text`);
    if (r[0]?.v === 'true') return true;
    if (r[0]?.v === 'false') return false;
    return fallback;
  }

  /** POST /reports/packs/versions: record the version of a finished pack run. */
  async record(auth: AuthContext, raw: unknown): Promise<PackVersionRow> {
    await this.access.requireRegions('dashboard', 'view');
    if (!(await this.access.hasGrant(auth, 'dashboard', 'export'))) throw problems.forbidden('action_forbidden', 'You need the export right on the dashboard.');
    const b = parse(recordPackVersionSchema, raw);
    try {
      const r = await this.door.queryRows<{ j: PackVersionRow }[]>(Prisma.sql`SELECT public.pmo_pack_version_record(${b.pack_key}::text, ${b.as_of}::date, ${b.scope}::text, ${b.scope_ref ?? null}::text, ${b.kind}::text, ${b.format}::text, ${auth.user.id}::uuid, ${JSON.stringify(b.snapshot)}::jsonb, ${auth.user.id}::uuid) AS j`);
      return r[0]!.j;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  /** GET /reports/packs/versions: the versions of one pack, newest first. */
  async listVersions(auth: AuthContext, query: Record<string, unknown>): Promise<{ pack_key: string; versions: PackVersionRow[] }> {
    await this.access.requireRegions('dashboard', 'view');
    const q = parse(listVersionsQuerySchema, query);
    const r = await this.door.queryRows<{ j: { pack_key: string; versions: PackVersionRow[] } }[]>(Prisma.sql`SELECT public.pmo_pack_versions_json(${q.pack_key}::text, ${q.limit}::int) AS j`);
    return r[0]!.j;
  }

  /** GET /reports/packs/versions/:packKey/:version: one version, as it was, with its snapshot. Opening it is audited. */
  async getVersion(auth: AuthContext, packKey: string, version: number): Promise<PackVersionRow> {
    await this.access.requireRegions('dashboard', 'view');
    const r = await this.door.queryRows<{ j: PackVersionRow | null }[]>(Prisma.sql`SELECT public.pmo_pack_version_json(${packKey}::text, ${version}::int) AS j`);
    const row = r[0]?.j ?? null;
    if (!row) throw problems.notFound('That pack version does not exist.');
    await this.audit(auth, 'pmo_pack_archive_open', row.id, { pack_key: packKey, version_no: version });
    return row;
  }

  /** GET /reports/packs/archive/:id (+ /download): one archived pack by id, as it was. Opening it is audited. */
  async archiveVersion(auth: AuthContext, id: string): Promise<PackVersionRow> {
    await this.access.requireRegions('dashboard', 'view');
    const rows = await this.door.queryRows<PackVersionRow[]>(Prisma.sql`SELECT id, pack_key, version_no, as_of, scope, scope_ref, kind, format, owner_id, snapshot, created_at FROM public.pmo_pack_versions WHERE id = ${id}::uuid`);
    const row = rows[0];
    if (!row) throw problems.notFound('That archived pack does not exist.');
    await this.audit(auth, 'pmo_pack_archive_open', row.id, { pack_key: row.pack_key, version_no: row.version_no });
    return row;
  }

  /** GET /reports/packs/compare: the numeric differences between two versions, biggest change first. */
  async compare(auth: AuthContext, query: Record<string, unknown>): Promise<PackDiff & { summary: { total: number; major: number; top: PackDiff['changes'] } }> {
    await this.access.requireRegions('dashboard', 'view');
    const q = parse(compareQuerySchema, query);
    if (!(await this.settingBool('reports.pack_compare_enabled', false))) throw problems.forbidden('action_forbidden', 'Version comparison is switched off in the report settings.');
    if (q.a === q.b) throw problems.validation([{ path: '/b', code: 'invalid', message: 'Compare two different versions.' }]);
    try {
      const r = await this.door.queryRows<{ j: PackDiff }[]>(Prisma.sql`SELECT public.pmo_pack_version_diff(${q.pack_key}::text, ${q.a}::int, ${q.b}::int) AS j`);
      const diff = r[0]!.j;
      return { ...diff, summary: summarizePackDiff(diff) };
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  /** GET /reports/packs/archive: past packs by scope, kind, date and text search. */
  async archive(auth: AuthContext, query: Record<string, unknown>): Promise<{ total: number; resend_enabled: boolean; items: PackVersionRow[] }> {
    await this.access.requireRegions('dashboard', 'view');
    const q = parse(archiveQuerySchema, query);
    const r = await this.door.queryRows<{ j: { total: number; resend_enabled: boolean; items: PackVersionRow[] } }[]>(
      Prisma.sql`SELECT public.pmo_pack_archive_json(${q.scope ?? null}::text, ${q.kind ?? null}::text, ${q.from ?? null}::date, ${q.to ?? null}::date, ${q.search ?? null}::text, ${q.limit}::int, ${q.offset}::int) AS j`,
    );
    return r[0]!.j;
  }

  /**
   * POST /reports/packs/archive/:id/resend: re-send an archived pack to its recorded recipients, in its original
   * format, after re-checking the caller's export grant and the recipients' grants. The stored export spec is
   * re-run through the normal Master export start path (same rights, region rules, audit, mail notice and
   * download as a scheduled export), so a re-sent pack is never wider than the original run.
   */
  async resend(auth: AuthContext, id: string, raw: unknown): Promise<{ job: Record<string, unknown>; version_no: number; pack_key: string }> {
    await this.access.requireRegions('dashboard', 'view');
    if (!(await this.access.hasGrant(auth, 'dashboard', 'export'))) throw problems.forbidden('action_forbidden', 'You need the export right on the dashboard.');
    if (!(await this.settingBool('reports.pack_resend_enabled', false))) throw problems.forbidden('action_forbidden', 'Re-sending archived packs is switched off in the report settings.');
    const b = parse(resendBodySchema, raw);
    const rows = await this.door.queryRows<PackVersionRow[]>(Prisma.sql`SELECT id, pack_key, version_no, as_of, scope, scope_ref, kind, format, owner_id, snapshot, created_at FROM public.pmo_pack_versions WHERE id = ${id}::uuid`);
    const row = rows[0];
    if (!row) throw problems.notFound('That archived pack does not exist.');
    const isOwner = row.owner_id !== null && row.owner_id === auth.user.id;
    if (!isOwner && !(await this.access.isSystemAdmin())) throw problems.forbidden('action_forbidden', 'Only the owner of the schedule or a System Admin re-sends an archived pack.');
    const spec = (row.snapshot as Record<string, unknown> | null)?.spec;
    if (spec === undefined || spec === null || typeof spec !== 'object') throw problems.validation([{ path: '/snapshot/spec', code: 'invalid', message: 'This archived pack kept no export spec, so it cannot be re-sent.' }]);
    const recipients = (row.snapshot as Record<string, unknown>).recipients;
    if (Array.isArray(recipients)) {
      for (const userId of recipients) {
        if (typeof userId !== 'string') continue;
        const ok = await this.door.queryRows<{ exists: boolean }[]>(Prisma.sql`SELECT EXISTS (SELECT 1 FROM public.users WHERE id = ${userId}::uuid AND status = 'active') AS "exists"`);
        if (!ok[0]?.exists) throw problems.validation([{ path: '/snapshot/recipients', code: 'invalid', message: 'A recorded recipient is no longer an active user; re-send is refused.' }]);
      }
    }
    // No HTTP response to wait for here: run the export at once, in the same request, as a scheduled export does when its owner opens Exports.
    const job = await this.exports.start(auth, spec, `pack-resend-${row.id}`, (go) => go(), { name: `${row.pack_key} v${row.version_no}` });
    await this.audit(auth, 'pmo_pack_version_resend', row.id, { pack_key: row.pack_key, version_no: row.version_no, reason: b.reason });
    return { job, version_no: row.version_no, pack_key: row.pack_key };
  }
}
