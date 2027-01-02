import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService, type DbAction } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import {
  QR_FAMILIES, issueQrToken, normalizeQrTrustSettings, qrVerifyPath, verifyQrTokenOffline,
  type QrFamily, type QrTrustSettings,
} from './signed-qr';

const issueBody = z.object({
  family: z.enum(QR_FAMILIES), ref_id: z.string().trim().min(1).max(200), code: z.string().trim().min(1).max(120),
}).strict();
const revokeBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

interface LabelRow {
  jti: string; family: string; ref_id: string; code: string; status: string; kid: string;
  issued_at: string; expires_at: string | null; revoked_at: string | null; superseded_by: string | null; updated_at: string;
}

/**
 * The write grant that owns each label family, from the permission catalogue:
 * warehouse item/serial and site-sign labels are warehouse writes, a library
 * form label is a library.forms create, an asset label is a contract_lifecycle
 * edit and a document label is a sites.documents edit. A register record label
 * is owned by the record's own register, so its module is resolved in the
 * database door (qr_label_write_allowed, migration 12522) from the record's
 * register_key; every family is additionally checked there against the owning
 * row (existence, code match, region) before any write. Fail-closed: a family
 * without a proven owner grant here and in the door is refused, never opened
 * to every signed-in caller.
 */
const FAMILY_WRITE: Record<QrFamily, [string, DbAction][] | null> = {
  register_record: null,
  warehouse_item: [['warehouse', 'edit'], ['warehouse_items', 'edit']],
  warehouse_serial: [['warehouse', 'edit']],
  library_form: [['library.forms', 'create'], ['library', 'create']],
  site_sign: [['warehouse', 'edit']],
  asset: [['contract_lifecycle', 'edit']],
  document: [['sites.documents', 'edit'], ['sites', 'edit']],
};

/**
 * Signed QR labels (trust item 19): one register for every family (register records, warehouse,
 * library forms, field/site-sign, assets, documents). Issuing supersedes the previous active label
 * of the same family+reference (database trigger); revoking keeps the row and notifies through the
 * central notifications unit. A scan shows integrity, current status and last-update time; a revoked
 * or superseded label says so instead of opening as if nothing changed. Issue and revoke are writes
 * on the owning family: the caller needs that family's write grant and a reference that exists,
 * matches the code and is visible in the caller's regions, checked here and again in the definer
 * doors of migration 12522 before any insert (and its supersede) or update.
 */
@Injectable()
export class QrLabelsService {
  constructor(private readonly dbCall: DbCallService, private readonly access: AccessService) {}

  async settings(): Promise<QrTrustSettings> {
    const rows = await this.dbCall.rows<{ v: unknown }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = 'qr_labels.trust'`).catch((err: unknown) => { console.warn('[p1] swallowed error in qr-labels.service.ts:', err instanceof Error ? err.name : 'unknown'); return []; });
    return normalizeQrTrustSettings(rows[0]?.v);
  }

  /**
   * The family write guard: the catalogue grant first (403, naming no reference),
   * then the database door resolves the reference in its owning table and checks
   * existence, code match and region visibility (404, exactly like a reference
   * that does not exist, so another family's rows are never revealed).
   */
  private async requireFamilyWrite(auth: AuthContext, family: QrFamily, refId: string, code: string): Promise<void> {
    if (family === 'site_sign') await this.access.requireModuleView(auth, 'warehouse');
    const grants = FAMILY_WRITE[family];
    if (grants) {
      let held = false;
      for (const [module, action] of grants) if (await this.access.hasGrant(auth, module, action)) { held = true; break; }
      if (!held) throw problems.forbidden('action_forbidden', `You need ${grants[0]![1]} on ${grants[0]![0]} to write a ${family} label.`);
    }
    const rows = await this.dbCall.rows<{ ok: boolean }[]>(
      Prisma.sql`SELECT qr_label_write_allowed(${family}, ${refId}, ${code}) AS ok`);
    if (rows[0]?.ok !== true) throw problems.notFound('No such reference for a signed QR label.');
  }

  async issue(auth: AuthContext, raw: unknown) {
    const b = parse(issueBody, raw);
    const cfg = await this.settings();
    const fam = cfg.families[b.family]!;
    if (!cfg.enabled || !fam.enabled) throw problems.forbidden('action_forbidden', 'Signed QR labels are turned off for this family.');
    await this.requireFamilyWrite(auth, b.family, b.ref_id, b.code);
    const { token, payload } = issueQrToken({ family: b.family, ref: b.ref_id, code: b.code, ttlDays: fam.ttl_days });
    const row = await this.dbCall.call<LabelRow>(auth, Prisma.sql`
      SELECT qr_label_issue(${payload.jti}::uuid, ${b.family}, ${b.ref_id}, ${b.code}, ${payload.kid},
        ${payload.exp ? new Date(payload.exp * 1000) : null}) AS r`);
    return { ...row, token, verify_path: qrVerifyPath(token) };
  }

  /** Online scan verdict: integrity + live status + last update. Minimal fields only. */
  async verify(token: string, opts: { publicDoor?: boolean } = {}) {
    const cfg = await this.settings();
    const off = verifyQrTokenOffline(token, { revokedKids: cfg.revoked_kids });
    // The public door answers nothing until the family's public-verify switch
    // is proven on: a token that does not verify carries no proven family, so
    // it is refused 403 exactly like a family whose switch is off (the
    // contract's "otherwise 403"), never a 200 unknown verdict. The signed-in
    // verify door keeps the unknown verdict for a bad token.
    if (opts.publicDoor) {
      const fam = off.payload ? cfg.families[off.payload.fam] : undefined;
      if (!(cfg.enabled && fam?.public_verify)) throw problems.forbidden('action_forbidden', 'Public QR verification is turned off for this family.');
    }
    if (!off.payload) return { integrity: off.integrity, status: 'unknown', revocation_fresh: true, family: null, code: null, updated_at: null };
    const rows = await this.dbCall.rows<{ r: LabelRow | null }[]>(
      Prisma.sql`SELECT qr_label_status(${off.payload.jti}::uuid) AS r`).catch(() => [] as { r: LabelRow | null }[]);
    const row = rows[0]?.r ?? null;
    const status = !row ? 'unknown' : row.status === 'active' && row.expires_at && new Date(row.expires_at).getTime() <= Date.now() ? 'expired' : row.status;
    return {
      integrity: off.integrity, status, revocation_fresh: true,
      family: off.payload.fam, code: off.payload.code,
      issued_at: row?.issued_at ?? new Date(off.payload.iat * 1000),
      updated_at: row?.updated_at ?? null, revoked_at: row?.revoked_at ?? null,
      superseded_by: row?.superseded_by ?? null,
    };
  }

  async revoke(auth: AuthContext, jti: string, raw: unknown) {
    const b = parse(revokeBody, raw);
    // Read the label first through the door that only reveals it to a caller who
    // may write its family and reference; then apply the same guard as issue
    // before the update, which the revoke door repeats under its row lock.
    const targetRows = await this.dbCall.rows<{ r: { family: QrFamily; ref_id: string; code: string } | null }[]>(
      Prisma.sql`SELECT qr_label_revoke_target(${jti}::uuid) AS r`);
    const target = targetRows[0]?.r;
    if (!target) throw problems.notFound('No active signed QR label with that id.');
    await this.requireFamilyWrite(auth, target.family, target.ref_id, target.code);
    const row = await this.dbCall.call<LabelRow>(auth, Prisma.sql`
      SELECT qr_label_revoke(${jti}::uuid, ${b.reason}) AS r`);
    await this.dbCall.rows(Prisma.sql`SELECT notify('qr_label_revoked', 'qr_signed_label', ${jti}::uuid,
      ARRAY[${auth.user.id}::uuid], 'Signed QR label revoked', ${`${row.family} ${row.code}: ${b.reason}`}, NULL) AS n`).catch((err: unknown) => { console.warn('[p1] swallowed error in qr-labels.service.ts:', err instanceof Error ? err.name : 'unknown'); return []; });
    return row;
  }

  /** Field scan door: a signed token resolves to its family reference; unsigned codes pass only when the family allows. */
  async scan(auth: AuthContext, raw: unknown) {
    const b = parse(z.object({ family: z.enum(QR_FAMILIES), scanned: z.string().trim().min(1).max(2000) }).strict(), raw);
    if (b.family === 'site_sign') await this.access.requireModuleView(auth, 'warehouse');
    const cfg = await this.settings();
    const fam = cfg.families[b.family]!;
    const token = b.scanned.includes('token=') ? decodeURIComponent(b.scanned.split('token=')[1]!.split('&')[0]!) : b.scanned;
    if (token.startsWith('qr1.')) {
      const v = await this.verify(token);
      if (v.family !== b.family) throw problems.validation([{ path: '/scanned', code: 'invalid', message: 'This label belongs to another family.' }]);
      return { signed: true, ...v };
    }
    if (fam.require_signed_scan) throw problems.validation([{ path: '/scanned', code: 'invalid', message: 'A signed QR label is required for this family.' }]);
    return { signed: false, integrity: 'unsigned', status: 'unknown', revocation_fresh: false, family: b.family, code: b.scanned.slice(0, 120), updated_at: null };
  }
}
