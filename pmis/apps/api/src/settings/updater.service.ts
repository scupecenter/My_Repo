import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { SettingsEngineService } from './settings-engine.service';

const reason = z.string().trim().min(3).max(1000);
const settingsBody = z.object({
  reason,
  settings: z.object({
    mode: z.enum(['off', 'check_only', 'manual', 'auto']).optional(),
    feed_url: z.string().trim().max(500).regex(/^(https:\/\/.*)?$/, 'feed_url must be HTTPS').optional(),
    maintenance_window: z.object({
      enabled: z.boolean(), days: z.array(z.number().int().min(0).max(6)).max(7),
      start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/),
      timezone: z.string().trim().min(1).max(60),
    }).strict().optional(),
    require_backup: z.boolean().optional(),
    airgapped: z.boolean().optional(),
    channel: z.enum(['stable', 'beta']).optional(),
    auto_rollback: z.boolean().optional(),
    health_url: z.string().trim().max(500).optional(),
  }).strict(),
}).strict();
const commandBody = z.object({
  reason,
  kind: z.enum(['check', 'apply', 'import']),
  file: z.string().trim().min(1).max(500).optional(),
}).strict();
const hostClaimBody = z.object({}).strict();
const hostReportBody = z.object({
  command_id: z.guid(),
  status: z.enum(['available', 'applied', 'rolled_back', 'failed', 'deferred']),
  result: z.record(z.string(), z.unknown()).optional(),
}).strict();

/**
 * On-prem pull updater (999673): settings are declared updater.* keys written
 * only through the one settings-engine door; commands queue in the database
 * for the independent host service (pmis/tools/updater), which claims and
 * reports through token-hash doors. The API itself never touches the host.
 */
@Injectable()
export class UpdaterService {
  constructor(
    private readonly call: DbCallService,
    private readonly stepUp: StepUpService,
    private readonly engine: SettingsEngineService,
  ) {}

  async state() {
    return this.call.json(Prisma.sql`SELECT public.updater_state_json() AS j`);
  }

  async saveSettings(auth: AuthContext, raw: unknown) {
    const b = parse(settingsBody, raw);
    await this.stepUp.require(auth);
    for (const [key, value] of Object.entries(b.settings)) {
      if (value === undefined) continue;
      await this.engine.save(auth, { key: `updater.${key}`, scope: 'global', value, reason: b.reason }, undefined);
    }
    return this.state();
  }

  async command(auth: AuthContext, raw: unknown) {
    const b = parse(commandBody, raw);
    await this.stepUp.require(auth);
    const payload = b.kind === 'import' ? { file: b.file ?? '' } : {};
    if (b.kind === 'import' && !b.file) {
      throw problems.validation([{ path: '/file', code: 'required', message: 'The air-gapped bundle file name on the host is required.' }]);
    }
    return this.call.json(Prisma.sql`SELECT public.updater_command_create(${b.kind}::text, ${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS j`);
  }

  /** Rotate the host token: generated here, shown once, stored only as SHA-256. */
  async rotateHostToken(auth: AuthContext, raw: unknown) {
    const b = parse(z.object({ reason }).strict(), raw);
    await this.stepUp.require(auth);
    const token = randomBytes(32).toString('hex');
    const hash = createHash('sha256').update(token).digest('hex');
    await this.call.json(Prisma.sql`SELECT public.updater_host_token_set(${hash}::text, ${b.reason}::text) AS j`);
    return { token, note: 'Shown once. Put it in the updater host service env file as UPDATER_HOST_TOKEN.' };
  }

  private hostHash(header: string | undefined): string {
    const token = (header ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!token) throw problems.unauthenticated();
    return createHash('sha256').update(token).digest('hex');
  }

  async hostClaim(header: string | undefined, raw: unknown) {
    parse(hostClaimBody, raw ?? {});
    return this.call.clientResult(Prisma.sql`SELECT public.updater_host_claim(${this.hostHash(header)}::text) AS r`);
  }

  async hostReport(header: string | undefined, raw: unknown) {
    const b = parse(hostReportBody, raw);
    return this.call.clientResult(Prisma.sql`SELECT public.updater_host_report(${this.hostHash(header)}::text, ${b.command_id}::uuid, ${b.status}::text, ${JSON.stringify(b.result ?? {})}::jsonb) AS r`);
  }
}
