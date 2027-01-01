import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { assertNotRollback, hostClaimSettings, reportTokenMatches, verifyManifest, verifyPackage, type UpdateManifest } from './updater-core';
import { trustAnchors } from '../common/trust-anchors';

const reason = z.string().trim().min(3).max(1000);
const putBody = z.object({
  mode: z.enum(['off', 'check_only', 'manual_approve', 'auto_in_window']),
  feed_url: z.string().trim().max(500),
  maintenance_window: z.object({ days: z.array(z.number().int().min(0).max(6)).max(7), start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/) }).strict(),
  require_backup: z.boolean(),
  allow_airgapped_import: z.boolean(),
  signing_public_key: z.string().trim().max(4000),
  channel: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/i).optional(),
  auto_rollback: z.boolean().optional(),
  health_url: z.string().trim().max(500).optional(),
  report_token_hash: z.string().trim().regex(/^([0-9a-f]{64})?$/).optional(),
  reason,
}).strict();
const approveBody = z.object({ version: z.string().trim().min(1).max(64), manifest: z.record(z.string(), z.unknown()).optional(), allow_downgrade_override: z.boolean().optional(), reason }).strict();
const importBody = z.object({
  manifest: z.record(z.string(), z.unknown()),
  package_base64: z.string().min(1).max(200_000_000),
  allow_downgrade_override: z.boolean().optional(), reason,
}).strict();
const reportBody = z.object({
  event: z.enum(['updater.available', 'updater.started', 'updater.succeeded', 'updater.failed', 'updater.rolled_back']),
  version: z.string().trim().min(1).max(64), from_version: z.string().trim().max(64).nullable().optional(),
  state: z.enum(['available', 'started', 'succeeded', 'failed', 'rolled_back']).optional(),
  detail: z.string().max(2000).nullable().optional(),
}).strict();

type Json = Record<string, unknown>;

/**
 * On-Prem Pull Updater administration (items 118-123, migration 9703).
 * The API never downloads or applies anything: the host service outside the
 * API pulls, verifies, backs up, applies and rolls back. Here a System Admin
 * configures the updater.* settings-engine keys (step-up, reason, audited by
 * the settings door), approves a version in manual_approve mode, validates an
 * air-gapped bundle with the same signature/SHA/anti-rollback rules, and the
 * host reports its runs back with a token whose SHA-256 hash alone is stored.
 * Every run lands in updater_runs + the updater_events Outbox (Automation
 * Tower intake); no private cron exists.
 */
@Injectable()
export class UpdaterService {
  constructor(
    private readonly door: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw problems.forbidden('action_forbidden', 'Only a System Admin manages the on-prem updater.');
  }

  private async setting(key: string): Promise<unknown> {
    const rows = await this.door.rows<{ value: unknown }>(Prisma.sql`SELECT value FROM settings WHERE key = ${key}`);
    return rows[0]?.value ?? null;
  }

  /**
   * Session-less host-door setting read. The claim/report doors are @Public:
   * the host has no session, so the request transaction carries no signed
   * actor and, since the V14 RLS true-closure sweep (202701010201), settings
   * rows are invisible to a no-actor read -- the stored token hash read as
   * empty and even the right token was refused. Read under the existing
   * signed updater_report job context instead, exactly as report() already
   * records: the hash is compared server-side and never returned, and no
   * RLS policy is loosened for the no-actor path.
   */
  private async hostSetting(key: string): Promise<unknown> {
    const rows = await this.door.jobRows<{ value: unknown }>('updater_report',
      Prisma.sql`SELECT value FROM settings WHERE key = ${key}`);
    return rows[0]?.value ?? null;
  }

  async state(): Promise<Json> {
    await this.requireAdmin();
    await this.door.rows(Prisma.sql`SELECT updater_events_consume(100)`).catch(() => []);
    const rows = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT updater_state() AS r`);
    return rows[0]!.r;
  }

  async saveSettings(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.requireAdmin();
    const b = parse(putBody, raw);
    if (b.feed_url && !b.feed_url.startsWith('https://')) throw problems.validation([{ path: '/feed_url', code: 'invalid', message: 'updater.feed_url must be https.' }]);
    if (b.health_url && !/^https?:\/\//.test(b.health_url)) throw problems.validation([{ path: '/health_url', code: 'invalid', message: 'updater.health_url must be an http(s) URL.' }]);
    await this.stepUp.require(auth);
    const entries: [string, unknown][] = [
      ['updater.mode', b.mode], ['updater.feed_url', b.feed_url], ['updater.maintenance_window', b.maintenance_window],
      ['updater.require_backup', b.require_backup], ['updater.allow_airgapped_import', b.allow_airgapped_import],
      ['updater.signing_public_key', b.signing_public_key],
    ];
    if (b.report_token_hash !== undefined) entries.push(['updater.report_token_hash', b.report_token_hash]);
    if (b.channel !== undefined) entries.push(['updater.channel', b.channel]);
    if (b.auto_rollback !== undefined) entries.push(['updater.auto_rollback', b.auto_rollback]);
    if (b.health_url !== undefined) entries.push(['updater.health_url', b.health_url]);
    for (const [key, value] of entries) {
      await this.door.rows(Prisma.sql`SELECT admin_save_setting(${key}::text, 'global'::text, NULL::text, NULL::uuid, NULL::text, ${JSON.stringify(value)}::jsonb, ${b.reason}::text, NULL::int) AS j`);
    }
    return this.state();
  }

  private async record(kind: string, state: string, from: string | null, to: string, source: string, detail: string | null, why: string): Promise<Json> {
    const rows = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT updater_record(${kind}::text, ${state}::text, ${from}::text, ${to}::text, ${source}::text, ${detail}::text, ${why}::text) AS r`);
    return rows[0]!.r;
  }

  private async verified(manifestRaw: Record<string, unknown>, override: boolean): Promise<UpdateManifest> {
    const pub = String((await this.setting('updater.signing_public_key')) ?? '');
    const current = String((await this.setting('updater.current_version')) ?? '');
    try {
      const manifest = verifyManifest(manifestRaw as UpdateManifest, pub, trustAnchors().trustBundle ?? null);
      assertNotRollback(manifest, current, override, 0, String((await this.setting('updater.channel')) ?? '') || null);
      return manifest;
    } catch (e) {
      throw new ProblemException(422, 'validation_failed', { detail: e instanceof Error ? e.message : 'The update manifest was refused.' });
    }
  }

  /** Manual approval: the customer admin approves one exact version; the host applies only that version. */
  async approve(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.requireAdmin();
    const b = parse(approveBody, raw);
    await this.stepUp.require(auth);
    const mode = String((await this.setting('updater.mode')) ?? 'off');
    if (mode === 'off' || mode === 'check_only') throw new ProblemException(409, 'invalid_transition', { detail: `updater.mode is ${mode}; switch it to manual_approve or auto_in_window before approving a version.` });
    if (b.manifest) {
      const manifest = await this.verified(b.manifest, b.allow_downgrade_override === true);
      if (manifest.version !== b.version) throw problems.validation([{ path: '/version', code: 'invalid', message: 'The approved version must equal the signed manifest version.' }]);
    }
    await this.door.rows(Prisma.sql`SELECT admin_save_setting('updater.approved_version'::text, 'global'::text, NULL::text, NULL::uuid, NULL::text, ${JSON.stringify(b.version)}::jsonb, ${b.reason}::text, NULL::int) AS j`);
    const current = String((await this.setting('updater.current_version')) ?? '') || null;
    return this.record('approve', 'approved', current, b.version, 'pull', b.allow_downgrade_override ? 'customer-admin downgrade override' : null, b.reason);
  }

  /** Air-gapped import validation: one bundle file, same checks as the pull path; the host service applies it. */
  async importBundle(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.requireAdmin();
    const b = parse(importBody, raw);
    await this.stepUp.require(auth);
    if ((await this.setting('updater.allow_airgapped_import')) === false) {
      throw new ProblemException(409, 'invalid_transition', { detail: 'Air-gapped import is switched off (updater.allow_airgapped_import).' });
    }
    const manifest = await this.verified(b.manifest, b.allow_downgrade_override === true);
    try { verifyPackage(manifest, Buffer.from(b.package_base64, 'base64')); } catch (e) {
      throw new ProblemException(422, 'validation_failed', { detail: e instanceof Error ? e.message : 'The package was refused.' });
    }
    const current = String((await this.setting('updater.current_version')) ?? '') || null;
    const run = await this.record('import', 'approved', current, manifest.version, 'airgapped', 'signed bundle validated; host service applies it', b.reason);
    await this.door.rows(Prisma.sql`SELECT admin_save_setting('updater.approved_version'::text, 'global'::text, NULL::text, NULL::uuid, NULL::text, ${JSON.stringify(manifest.version)}::jsonb, ${b.reason}::text, NULL::int) AS j`);
    return run;
  }

  /** Rotate the host token (folded from #4409): generated here, shown once, stored only as SHA-256. */
  async rotateHostToken(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.requireAdmin();
    const b = parse(z.object({ reason }).strict(), raw);
    await this.stepUp.require(auth);
    const token = randomBytes(32).toString('hex');
    const hash = createHash('sha256').update(token).digest('hex');
    await this.door.rows(Prisma.sql`SELECT admin_save_setting('updater.report_token_hash'::text, 'global'::text, NULL::text, NULL::uuid, NULL::text, ${JSON.stringify(hash)}::jsonb, ${b.reason}::text, NULL::int) AS j`);
    return { token, note: 'Shown once. Put it in the updater host config as reportToken (with apiUrl), never in the database.' };
  }

  /**
   * Host claim (folded from #4409): the host service polls with its token and
   * receives the screen settings + approved version, so the screen is the one
   * source of truth and the host config file carries only apiUrl + token +
   * host-local commands. The token hash itself is never returned.
   */
  async hostClaim(token: string | undefined): Promise<Json> {
    const stored = String((await this.hostSetting('updater.report_token_hash')) ?? '');
    if (!reportTokenMatches(token ?? '', stored)) throw problems.forbidden('action_forbidden', 'The updater host token does not match.');
    const rows = await this.door.jobRows<{ key: string; value: unknown }>('updater_report',
      Prisma.sql`SELECT key, value FROM settings WHERE key LIKE 'updater.%'`);
    const settings = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    return { settings: hostClaimSettings(settings), claimed_at: new Date().toISOString() };
  }

  /** Host report: no session, the report token (hash compared) is the proof; rate of trust is one exact hash. */
  async report(token: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(reportBody, raw);
    const stored = String((await this.hostSetting('updater.report_token_hash')) ?? '');
    if (!reportTokenMatches(token ?? '', stored)) throw problems.forbidden('action_forbidden', 'The updater report token does not match.');
    const state = b.state ?? b.event.replace('updater.', '');
    const kind = state === 'rolled_back' ? 'rollback' : state === 'available' ? 'check' : 'apply';
    // The database door re-checks: System Admin or no actor under the
    // updater_report job context. The host has no session, so the record
    // runs in its own signed job transaction (jobRows), never in the
    // request transaction where an actor may be present.
    const rows = await this.door.jobRows<{ r: Json }>('updater_report',
      Prisma.sql`SELECT updater_record(${kind}::text, ${state}::text, ${b.from_version ?? null}::text, ${b.version}::text, 'host_report'::text, ${b.detail ?? null}::text, 'host updater report'::text) AS r`);
    return rows[0]!.r;
  }
}
