import { Inject, Injectable, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { makeVault, type Vault } from '../integrations/framework/secret-vault';
import { BI_PACKAGE, BI_TOOL_TEMPLATES, biConfigCanonical, biOdataFingerprint, type BiConflictPolicy } from './bi-package';
import { problems } from '../common/problem';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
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
const fieldMapSchema = z.record(
  z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,80}$/),
  z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,80}$/),
).refine((m) => Object.keys(m).length <= 100, 'At most 100 field renames.');
const configFields = {
  field_map: fieldMapSchema.optional(),
  conflict_policy: z.enum(['manual', 'external_wins', 'local_wins']).optional(),
  push_url: z.string().trim().max(500)
    .refine((v) => /^https:\/\/[^/@\s]+(\/[^@\s]*)?$/.test(v), 'An https URL without credentials.')
    .nullable().optional(),
};
const odataPutBody = z.object({
  datasets: z.array(z.string().trim().min(1).max(100).regex(BI_DATASET_KEY_RE, 'A dataset key like reports.weekly_status.'))
    .max(200).refine((ds) => new Set(ds).size === ds.length, 'Every dataset key appears once.'),
  ...configFields,
  reason: z.string().trim().min(3).max(900),
}).strict();
const odataTestBody = z.object({
  datasets: z.array(z.string().trim().min(1).max(100).regex(BI_DATASET_KEY_RE)).max(200).optional(),
  ...configFields,
}).strict();

export interface BiOdataSettingDto {
  datasets: string[]; secret_configured: boolean; secret_fingerprint: string | null; fingerprint: string;
  field_map: Record<string, string>; conflict_policy: BiConflictPolicy; push_url: string | null;
  tested_fingerprint: string | null; tested_at: string | null;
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

  /** The exact Test fingerprint of a proposed/stored BI OData configuration. */
  private fingerprintOf(datasets: string[], secretFingerprint: string | null,
    cfg: { field_map?: Record<string, string> | null; conflict_policy?: string | null; push_url?: string | null }): string {
    return biOdataFingerprint(datasets, secretFingerprint, biConfigCanonical(cfg));
  }

  /** Activation gate: exposing datasets (or enabling the feed over exposed
   *  datasets) needs a recorded successful Test of exactly this fingerprint.
   *  Clearing the allowlist (deactivation) is always allowed. */
  private requireTestedFingerprint(cur: BiOdataSettingDto, datasets: string[],
    cfg: { field_map?: Record<string, string> | null; conflict_policy?: string | null; push_url?: string | null }): void {
    if (datasets.length === 0) return;
    if (!cur.secret_configured || !cur.secret_fingerprint) {
      throw problems.validation([{ path: '/secret', code: 'required',
        message: 'Set the sealed BI secret and run Test connection before exposing datasets.' }]);
    }
    const fp = this.fingerprintOf(datasets, cur.secret_fingerprint, cfg);
    if (cur.tested_fingerprint !== fp) {
      throw problems.validation([{ path: '/fingerprint', code: 'test_required',
        message: 'Run Test connection for exactly this configuration before saving or enabling it.' }]);
    }
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<BiFeedSettingDto> {
    const b = parse(putBody, raw);
    if (b.enabled) {
      const cur = await this.getOdata();
      this.requireTestedFingerprint(cur, cur.datasets, cur);
    }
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
    return { ...r, field_map: r.field_map ?? {}, conflict_policy: r.conflict_policy ?? 'manual',
      push_url: r.push_url ?? null, tested_fingerprint: r.tested_fingerprint ?? null,
      tested_at: r.tested_at ?? null,
      fingerprint: this.fingerprintOf(r.datasets, r.secret_fingerprint, r) };
  }

  async setOdata(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<BiOdataSettingDto> {
    await this.stepUp.require(auth);
    const b = parse(odataPutBody, raw);
    const etag = parseIfMatch(ifMatch);
    const cur = await this.getOdata();
    const cfg = {
      field_map: b.field_map ?? cur.field_map,
      conflict_policy: b.conflict_policy ?? cur.conflict_policy,
      push_url: b.push_url !== undefined ? b.push_url : cur.push_url,
    };
    // Fingerprint-bound save: a non-empty allowlist (activation) or a config
    // change over exposed datasets needs the recorded Test of exactly this.
    this.requireTestedFingerprint(cur, b.datasets, cfg);
    if (b.field_map !== undefined || b.conflict_policy !== undefined || b.push_url !== undefined) {
      await this.db.tx.$queryRaw(Prisma.sql`SELECT bi_odata_config_save(
        ${JSON.stringify(cfg.field_map)}::jsonb, ${cfg.conflict_policy}::text,
        ${cfg.push_url}::text, ${b.reason}::text) AS r`);
    }
    const rows = await this.db.tx.$queryRaw<{ r: BiOdataSettingDto }[]>(Prisma.sql`SELECT bi_odata_settings_save(${JSON.stringify(b.datasets)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
    void rows;
    const saved = await this.getOdata();
    // Notify the BI tool (pinned https, retry/DLQ) when a push URL is set.
    if (saved.push_url) await this.deliver('config_changed', saved).catch((err: unknown) => { console.warn('[p1] bi-settings.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    return saved;
  }

  /** Package catalogue + Report Center row (tab 3, OFF by default). */
  async report(): Promise<unknown> {
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT bi_report_json() AS r`);
    return { package: BI_PACKAGE, tools: BI_TOOL_TEMPLATES, report: rows[0]?.r ?? null };
  }

  /** The one integration secret vault (9991): master-key ring envelope,
   *  never an env/TOTP key sealing this connector secret directly. */
  private vault(): Vault {
    if (!this.config?.fileEnc) throw new Error('The secret vault is not configured.');
    return makeVault(this.config.fileEnc);
  }

  /** Sealed BI/OData shared secret: write-only from Settings, sealed in the
   *  one secret vault (9991), never returned; only presence + fingerprint. */
  async setOdataSecret(auth: AuthContext, raw: unknown): Promise<BiOdataSettingDto> {
    await this.stepUp.require(auth);
    const b = parse(z.object({
      secret: z.string().min(16).max(500).optional(),
      clear_secret: z.boolean().default(false),
      reason: z.string().trim().min(3).max(900),
    }).strict().refine((x) => x.clear_secret || Boolean(x.secret), 'A secret or clear_secret is required.'), raw);
    const cur = await this.getOdata();
    if (b.clear_secret && cur.datasets.length > 0) {
      throw problems.validation([{ path: '/secret', code: 'required',
        message: 'Clear the dataset allowlist before clearing the sealed secret.' }]);
    }
    const enc = b.clear_secret ? '' : this.vault().encrypt('bi_odata', b.secret!);
    const fp = b.clear_secret ? null : createHash('sha256').update(b.secret!, 'utf8').digest('hex').slice(0, 16);
    const rows = await this.db.tx.$queryRaw<{ r: BiOdataSettingDto }[]>(
      Prisma.sql`SELECT bi_odata_secret_save(${enc}::text, ${fp}::text, ${b.reason}::text) AS r`);
    void rows;
    // A rotated secret changes the fingerprint: the recorded Test no longer
    // matches, so reads/activation stay gated until a fresh Test passes.
    return this.getOdata();
  }

  /** Test connection: unseals the stored secret server-side, verifies it
   *  round-trips, and returns the config fingerprint the save must match. */
  async testOdata(raw?: unknown): Promise<unknown> {
    const proposed = parse(odataTestBody, raw ?? {});
    const cur = await this.getOdata();
    const datasets = proposed.datasets ?? cur.datasets;
    const cfg = {
      field_map: proposed.field_map ?? cur.field_map,
      conflict_policy: proposed.conflict_policy ?? cur.conflict_policy,
      push_url: proposed.push_url !== undefined ? proposed.push_url : cur.push_url,
    };
    const rows = await this.db.tx.$queryRaw<{ r: { secret_enc: string } }[]>(
      Prisma.sql`SELECT bi_odata_secret_state() AS r`);
    const enc = rows[0]?.r.secret_enc ?? '';
    let ok = true; let detail = 'OData dataset allowlist and sealed secret are in place.';
    if (enc) {
      try { this.vault().decrypt('bi_odata', enc); }
      catch { ok = false; detail = 'The sealed secret does not unseal in the secret vault; re-enter it.'; }
    } else if (datasets.length > 0) {
      ok = false; detail = 'Datasets are exposed but no sealed secret is configured.';
    }
    if (ok && cfg.push_url) {
      const resolved = await resolveWebhookUrl(cfg.push_url);
      if ('error' in resolved) { ok = false; detail = `The push URL is refused: ${resolved.error}.`; }
    }
    const fingerprint = this.fingerprintOf(datasets, cur.secret_fingerprint, cfg);
    // Record the result server-side: save/activation/read doors require this
    // exact fingerprint, so an untested change can never go live.
    await this.db.tx.$queryRaw(Prisma.sql`SELECT bi_odata_test_record(${fingerprint}::text, ${ok}::boolean) AS r`);
    return { ok, detail, datasets: datasets.length, secret_configured: cur.secret_configured,
      secret_fingerprint: cur.secret_fingerprint, fingerprint };
  }

  /** Pinned-https delivery of one BI event to the admin push URL (OFF when
   *  unset): bounded retry with backoff, then a dead letter on the one
   *  automation_event_outbox under a deterministic dedupe key. The sealed
   *  secret signs the payload (HMAC) and is never sent. */
  async deliver(event: string, cur?: BiOdataSettingDto): Promise<unknown> {
    const cfg = cur ?? await this.getOdata();
    if (!cfg.push_url) return { delivered: false, reason: 'push_url_off' };
    const fingerprint = this.fingerprintOf(cfg.datasets, cfg.secret_fingerprint, cfg);
    const dedupe = `bi_odata:delivery:${createHash('sha256')
      .update(`${cfg.push_url}|${event}|${fingerprint}`, 'utf8').digest('hex')}`;
    const body = JSON.stringify({ event, datasets: cfg.datasets, fingerprint,
      conflict_policy: cfg.conflict_policy, at: new Date().toISOString() });
    const rows = await this.db.tx.$queryRaw<{ r: { secret_enc: string } }[]>(
      Prisma.sql`SELECT bi_odata_secret_state() AS r`);
    const enc = rows[0]?.r.secret_enc ?? '';
    let signature = '';
    if (enc) {
      const { createHmac } = await import('node:crypto');
      signature = createHmac('sha256', this.vault().decrypt('bi_odata', enc))
        .update(body, 'utf8').digest('hex');
    }
    const resolved = await resolveWebhookUrl(cfg.push_url);
    let attempts = 0; let lastError: string | null = null; let delivered = false;
    if ('error' in resolved) {
      lastError = resolved.error;
    } else {
      for (attempts = 1; attempts <= 3; attempts += 1) {
        try {
          const res = await requestPinnedHttpsBody(resolved.target, {
            method: 'POST', timeoutMs: 10_000, maxResponseBytes: 64 * 1024,
            headers: { 'content-type': 'application/json', accept: 'application/json',
              'idempotency-key': dedupe,
              ...(signature ? { 'x-bi-signature': signature } : {}),
              'user-agent': 'bi-odata/1.0 (delivery; non-personal)' },
            body,
          });
          if (res.status >= 200 && res.status < 300) { delivered = true; break; }
          lastError = `HTTP ${res.status}`;
        } catch (e) {
          lastError = e instanceof Error ? e.message.split('\n')[0]! : 'unreachable';
        }
        if (attempts < 3) await new Promise((r) => setTimeout(r, attempts * 500));
      }
      if (delivered) attempts = Math.min(attempts, 3);
    }
    const status = delivered ? 'done' : 'dead';
    const rec = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT bi_delivery_record(
      ${dedupe}::text, ${event}::text, ${status}::text, ${attempts}::int,
      ${lastError}::text, ${JSON.stringify({ datasets: cfg.datasets, fingerprint })}::jsonb) AS r`);
    return { delivered, status, attempts, dedupe, record: rec[0]?.r ?? null };
  }

  /** Manual (re)delivery door: admin, step-up, reason; resends a dead letter. */
  async deliverNow(auth: AuthContext, raw: unknown): Promise<unknown> {
    await this.stepUp.require(auth);
    parse(z.object({ reason: z.string().trim().min(3).max(900) }).strict(), raw);
    const cur = await this.getOdata();
    this.requireTestedFingerprint(cur, cur.datasets, cur);
    return this.deliver('manual_delivery', cur);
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
