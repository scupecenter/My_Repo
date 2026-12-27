import { Inject, Injectable, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { BI_PACKAGE, BI_TOOL_TEMPLATES, biOdataFingerprint } from './bi-package';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const putBody = z.object({
  enabled: z.boolean(),
  row_cap: z.number().int().min(100).max(5000),
  daily_calls: z.number().int().min(0).max(100000),
  owner_ids: z.array(uuidSchema).max(20),
  reason: z.string().trim().min(3).max(900),
}).strict();

export const BI_DATASET_KEY_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
const odataPutBody = z.object({
  datasets: z.array(z.string().trim().min(1).max(100).regex(BI_DATASET_KEY_RE, 'A dataset key like reports.weekly_status.'))
    .max(200).refine((ds) => new Set(ds).size === ds.length, 'Every dataset key appears once.'),
  reason: z.string().trim().min(3).max(900),
}).strict();

export interface BiOdataSettingDto {
  datasets: string[]; secret_configured: boolean; secret_fingerprint: string | null; fingerprint: string;
  updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean;
}

export interface BiFeedSettingDto {
  enabled: boolean; row_cap: number; daily_calls: number; owner_ids: string[]; owners: { id: string; display_name: string; employee_id: string | null }[];
  updated_at: string | null; updated_by: { id: string; display_name: string } | null; version: number; can_edit: boolean;
}

/** Settings > Data > BI feed (migrations 1701, 1821): the switch, the owner accounts, the row cap and the daily call budget. System Admin only (the database door checks), a reason and a fresh step-up to change. */
@Injectable()
export class BiSettingsService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService,
    @Optional() @Inject(APP_CONFIG) private readonly config?: AppConfig) {}

  async get(): Promise<BiFeedSettingDto> {
    const rows = await this.db.tx.$queryRaw<{ r: BiFeedSettingDto }[]>(Prisma.sql`SELECT bi_feed_state() AS r`);
    return rows[0]!.r;
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<BiFeedSettingDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: BiFeedSettingDto }[]>(Prisma.sql`SELECT admin_set_bi_feed(${b.enabled}::boolean, ${b.row_cap}::int, ${b.daily_calls}::int,
      ${b.owner_ids}::uuid[], ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }

  /** ERP-SET-Odata-001 (migration 9789): the per-dataset OData allowlist (empty = every dataset off). Same System Admin gate, reason, If-Match and step-up as the feed itself. */
  async getOdata(): Promise<BiOdataSettingDto> {
    const rows = await this.db.tx.$queryRaw<{ r: BiOdataSettingDto }[]>(Prisma.sql`SELECT bi_odata_state() AS r`);
    const r = rows[0]!.r;
    return { ...r, fingerprint: biOdataFingerprint(r.datasets, r.secret_configured) };
  }

  async setOdata(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<BiOdataSettingDto> {
    await this.stepUp.require(auth);
    const b = parse(odataPutBody, raw);
    const etag = parseIfMatch(ifMatch);
    const rows = await this.db.tx.$queryRaw<{ r: BiOdataSettingDto }[]>(Prisma.sql`SELECT bi_odata_settings_save(${JSON.stringify(b.datasets)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }

  /** Package catalogue + Report Center row (tab 3, OFF by default). */
  async report(): Promise<unknown> {
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT bi_report_json() AS r`);
    return { package: BI_PACKAGE, tools: BI_TOOL_TEMPLATES, report: rows[0]?.r ?? null };
  }

  private secretKey(): Buffer {
    const key = this.config ? parseEncKey(this.config.totpEncKey) : null;
    if (!key) throw new Error('The secret key is not configured.');
    return key;
  }

  /** Sealed BI/OData shared secret: write-only from Settings, AES-GCM sealed
   *  (AAD bi.odata), never returned; only presence + fingerprint are shown. */
  async setOdataSecret(auth: AuthContext, raw: unknown): Promise<BiOdataSettingDto> {
    await this.stepUp.require(auth);
    const b = parse(z.object({
      secret: z.string().min(16).max(500).optional(),
      clear_secret: z.boolean().default(false),
      reason: z.string().trim().min(3).max(900),
    }).strict().refine((x) => x.clear_secret || Boolean(x.secret), 'A secret or clear_secret is required.'), raw);
    const enc = b.clear_secret ? '' : encryptSecret(this.secretKey(), 'bi.odata', Buffer.from(b.secret!, 'utf8'));
    const fp = b.clear_secret ? null : createHash('sha256').update(b.secret!, 'utf8').digest('hex').slice(0, 16);
    const rows = await this.db.tx.$queryRaw<{ r: BiOdataSettingDto }[]>(
      Prisma.sql`SELECT bi_odata_secret_save(${enc}::text, ${fp}::text, ${b.reason}::text) AS r`);
    const r = rows[0]!.r;
    return { ...r, fingerprint: biOdataFingerprint(r.datasets, r.secret_configured) };
  }

  /** Test connection: unseals the stored secret server-side, verifies it
   *  round-trips, and returns the config fingerprint the save must match. */
  async testOdata(): Promise<unknown> {
    const cur = await this.getOdata();
    const rows = await this.db.tx.$queryRaw<{ r: { secret_enc: string } }[]>(
      Prisma.sql`SELECT bi_odata_secret_state() AS r`);
    const enc = rows[0]?.r.secret_enc ?? '';
    let ok = true; let detail = 'OData dataset allowlist and sealed secret are in place.';
    if (enc) {
      try { decryptSecret(this.secretKey(), 'bi.odata', enc); }
      catch { ok = false; detail = 'The sealed secret does not unseal with the configured key; re-enter it.'; }
    } else if (cur.datasets.length > 0) {
      ok = false; detail = 'Datasets are exposed but no sealed secret is configured.';
    }
    return { ok, detail, datasets: cur.datasets.length, secret_configured: cur.secret_configured,
      secret_fingerprint: cur.secret_fingerprint, fingerprint: cur.fingerprint };
  }

  /** Full delete of the BI OData connection (row removed, not blanked). */
  async deleteOdata(auth: AuthContext, raw: unknown): Promise<unknown> {
    await this.stepUp.require(auth);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(900) }).strict(), raw);
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT bi_odata_delete(${b.reason}::text) AS r`);
    return rows[0]!.r;
  }
}
