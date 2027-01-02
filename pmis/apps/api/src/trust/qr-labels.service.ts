import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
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
  issued_at: Date; expires_at: Date | null; revoked_at: Date | null; superseded_by: string | null; updated_at: Date;
}

/**
 * Signed QR labels (trust item 19): one register for every family (register records, warehouse,
 * library forms, field/site-sign, assets, documents). Issuing supersedes the previous active label
 * of the same family+reference (database trigger); revoking keeps the row and notifies through the
 * central notifications unit. A scan shows integrity, current status and last-update time; a revoked
 * or superseded label says so instead of opening as if nothing changed.
 */
@Injectable()
export class QrLabelsService {
  constructor(private readonly db: DbService) {}

  async settings(): Promise<QrTrustSettings> {
    const rows = await this.db.tx.$queryRaw<{ v: unknown }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = 'qr_labels.trust'`).catch((err: unknown) => { console.warn('[p1] swallowed error in qr-labels.service.ts:', err instanceof Error ? err.name : 'unknown'); return []; });
    return normalizeQrTrustSettings(rows[0]?.v);
  }

  async issue(auth: AuthContext, raw: unknown) {
    const b = parse(issueBody, raw);
    const cfg = await this.settings();
    const fam = cfg.families[b.family]!;
    if (!cfg.enabled || !fam.enabled) throw problems.forbidden('action_forbidden', 'Signed QR labels are turned off for this family.');
    const { token, payload } = issueQrToken({ family: b.family, ref: b.ref_id, code: b.code, ttlDays: fam.ttl_days });
    const rows = await this.db.tx.$queryRaw<LabelRow[]>(Prisma.sql`
      INSERT INTO qr_signed_labels (jti, family, ref_id, code, kid, issued_by, issued_at, expires_at)
      VALUES (${payload.jti}::uuid, ${b.family}, ${b.ref_id}, ${b.code}, ${payload.kid}, ${auth.user.id}::uuid,
        to_timestamp(${payload.iat}), ${payload.exp ? new Date(payload.exp * 1000) : null})
      RETURNING jti::text AS jti, family, ref_id, code, status, kid, issued_at, expires_at, revoked_at, superseded_by::text AS superseded_by, updated_at`);
    return { ...rows[0], token, verify_path: qrVerifyPath(token) };
  }

  /** Online scan verdict: integrity + live status + last update. Minimal fields only. */
  async verify(token: string, opts: { publicDoor?: boolean } = {}) {
    const cfg = await this.settings();
    const off = verifyQrTokenOffline(token, { revokedKids: cfg.revoked_kids });
    if (!off.payload) return { integrity: off.integrity, status: 'unknown', revocation_fresh: true, family: null, code: null, updated_at: null };
    const fam = cfg.families[off.payload.fam];
    if (opts.publicDoor && !(cfg.enabled && fam?.public_verify)) throw problems.forbidden('action_forbidden', 'Public QR verification is turned off for this family.');
    const rows = await this.db.tx.$queryRaw<LabelRow[]>(Prisma.sql`
      SELECT jti::text AS jti, family, ref_id, code, status, kid, issued_at, expires_at, revoked_at, superseded_by::text AS superseded_by, updated_at
      FROM qr_signed_labels WHERE jti = ${off.payload.jti}::uuid`).catch(() => [] as LabelRow[]);
    const row = rows[0];
    const status = !row ? 'unknown' : row.status === 'active' && row.expires_at && row.expires_at.getTime() <= Date.now() ? 'expired' : row.status;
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
    const rows = await this.db.tx.$queryRaw<LabelRow[]>(Prisma.sql`
      UPDATE qr_signed_labels SET status = 'revoked', revoked_at = now(), revoked_by = ${auth.user.id}::uuid, revoke_reason = ${b.reason}
      WHERE jti = ${jti}::uuid AND status = 'active'
      RETURNING jti::text AS jti, family, ref_id, code, status, kid, issued_at, expires_at, revoked_at, superseded_by::text AS superseded_by, updated_at`);
    if (!rows[0]) throw problems.notFound('No active signed QR label with that id.');
    await this.db.tx.$queryRaw(Prisma.sql`SELECT notify('qr_label_revoked', 'qr_signed_label', ${jti}::uuid,
      ARRAY[${auth.user.id}::uuid], 'Signed QR label revoked', ${`${rows[0].family} ${rows[0].code}: ${b.reason}`}, NULL) AS n`).catch((err: unknown) => { console.warn('[p1] swallowed error in qr-labels.service.ts:', err instanceof Error ? err.name : 'unknown'); return []; });
    return rows[0];
  }

  /** Field scan door: a signed token resolves to its family reference; unsigned codes pass only when the family allows. */
  async scan(auth: AuthContext, raw: unknown) {
    const b = parse(z.object({ family: z.enum(QR_FAMILIES), scanned: z.string().trim().min(1).max(2000) }).strict(), raw);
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
