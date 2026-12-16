import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbCallService } from '../db/db-call.service';
import { StorageJobsService } from '../documents/storage-jobs.service';

const putBody = z.object({
  malware_scan: z.boolean(),
  csp_enforce: z.boolean(),
  // Full ClamAV admin settings (file protection item 1); absent keys keep the value in force.
  malware_socket: z.string().trim().max(300).nullable().optional(),
  malware_host: z.string().trim().min(1).max(253).regex(/^[A-Za-z0-9._-]+$/).optional(),
  malware_port: z.number().int().min(1).max(65535).optional(),
  malware_timeout_ms: z.number().int().min(1000).max(900000).optional(),
  malware_failure_mode: z.enum(['fail_closed', 'fail_open']).optional(),
  malware_unscanned_download: z.enum(['block', 'allow']).optional(),
  malware_excluded_extensions: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9]{1,10}$/)).max(50).optional(),
  malware_excluded_max_bytes: z.number().int().min(0).max(2_147_483_647).optional(),
  malware_retro_scan_batch: z.number().int().min(1).max(500).optional(),
  malware_rescan_on_signature_update: z.boolean().optional(),
  malware_signature_check_minutes: z.number().int().min(1).max(10080).optional(),
  malware_alerts_enabled: z.boolean().optional(),
  malware_retro_scan_now: z.boolean().optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const rescanBody = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

export interface SecurityOptionsDto {
  malware_scan: boolean;
  csp_enforce: boolean;
  malware_socket: string | null;
  malware_host: string;
  malware_port: number;
  malware_timeout_ms: number;
  malware_failure_mode: 'fail_closed' | 'fail_open';
  /** Whether an unscanned user upload may be downloaded before the retro scan passes it. Block is the default. */
  malware_unscanned_download: 'block' | 'allow';
  malware_excluded_extensions: string[];
  malware_excluded_max_bytes: number;
  malware_retro_scan_batch: number;
  malware_rescan_on_signature_update: boolean;
  malware_signature_check_minutes: number;
  malware_alerts_enabled: boolean;
  /** Stored objects waiting for a (retro) scan: unscanned + pending_rescan. */
  malware_unscanned_count: number;
  /** Stored files by scan state, plus the signature database version last seen (item 1). */
  scan_counts: { clean: number; unscanned: number; pending_rescan: number; infected: number; rescan_due: number; signature_version: string | null };
  /** clamd is configured on the server (MALWARE_SCAN=clamd). Without it the scan switch has nothing to turn on. */
  malware_scanner_installed: boolean;
  /** What an administrator must be told: `malware_scan_off` while the scan switch is off, `csp_report_only` while the policy enforcement is off. */
  notices: ('malware_scan_off' | 'malware_scanner_not_installed' | 'malware_unscanned_files' | 'csp_report_only')[];
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

type Row = Omit<SecurityOptionsDto, 'malware_scanner_installed' | 'notices'>;

/**
 * Settings > Security > Scan and page policy (migration 1121; file protection item 1, 2026-12-16): the ClamAV upload scan is ON by default at install with full admin settings, the policy is ON (enforce) by default. Turning the scan on requests a retro scan of every unscanned/pending object. OFF for the policy
 * means report-only (browsers report, nothing is blocked); ON means enforce. Every signed-in user reads the state; only a System Admin changes it, with a reason, a step-up and
 * If-Match, and the database audits it (security_options_update). While an option is off, `notices` lists it so the screen can tell an administrator.
 * The scan switch is read by the upload path (`security_option_active('malware_scan')`). The page policy switch flips the served header on this server: the chosen mode is
 * written to the state file (CSP_STATE_FILE, default /etc/sham/csp-mode) and the systemd unit sham-pmis-csp.path applies it to the nginx include (see
 * docs/ops/https-headers.md). A failed apply reverts the setting and answers 503.
 */
@Injectable()
export class SecurityOptionsService {
  private readonly log = new Logger('SecurityOptions');

  constructor(private readonly dbCall: DbCallService, private readonly stepUp: StepUpService, @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly storageJobs: StorageJobsService) {}

  private dto(r: Row): SecurityOptionsDto {
    const notices: SecurityOptionsDto['notices'] = [];
    if (!r.malware_scan) notices.push('malware_scan_off');
    else if (this.config.scan.mode !== 'clamd') notices.push('malware_scanner_not_installed');
    if ((r.scan_counts?.unscanned ?? 0) > 0) notices.push('malware_unscanned_files');
    if (!r.csp_enforce) notices.push('csp_report_only');
    return { ...r, malware_scanner_installed: this.config.scan.mode === 'clamd', notices };
  }

  private async one(auth: AuthContext, sql: Prisma.Sql): Promise<SecurityOptionsDto> {
    return this.dto(await this.dbCall.call<Row>(auth, sql));
  }

  get(auth: AuthContext): Promise<SecurityOptionsDto> {
    return this.one(auth, Prisma.sql`SELECT security_options_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<SecurityOptionsDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const before = await this.get(auth);
    const { reason, ...rest } = b;
    const merged = {
      malware_scan: rest.malware_scan, csp_enforce: rest.csp_enforce,
      malware_socket: rest.malware_socket !== undefined ? rest.malware_socket : before.malware_socket,
      malware_host: rest.malware_host ?? before.malware_host,
      malware_port: rest.malware_port ?? before.malware_port,
      malware_timeout_ms: rest.malware_timeout_ms ?? before.malware_timeout_ms,
      malware_failure_mode: rest.malware_failure_mode ?? before.malware_failure_mode,
      malware_unscanned_download: rest.malware_unscanned_download ?? before.malware_unscanned_download,
      malware_excluded_extensions: rest.malware_excluded_extensions ?? before.malware_excluded_extensions,
      malware_excluded_max_bytes: rest.malware_excluded_max_bytes ?? before.malware_excluded_max_bytes,
      malware_retro_scan_batch: rest.malware_retro_scan_batch ?? before.malware_retro_scan_batch,
      malware_rescan_on_signature_update: rest.malware_rescan_on_signature_update ?? before.malware_rescan_on_signature_update,
      malware_signature_check_minutes: rest.malware_signature_check_minutes ?? before.malware_signature_check_minutes,
      malware_alerts_enabled: rest.malware_alerts_enabled ?? before.malware_alerts_enabled,
      malware_retro_scan_now: rest.malware_retro_scan_now ?? false,
    };
    const r = await this.one(auth, Prisma.sql`SELECT admin_set_malware_scan_settings(${JSON.stringify(merged)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
    if (b.csp_enforce !== before.csp_enforce) await this.applyCsp(auth, b.csp_enforce, before, r);
    return r;
  }

  /** Scan now (item 1): a System Admin drains the rescan queue immediately (pending, unscanned retro
   *  scan, signature-due), with a reason and a step-up. Files not scanned with the current signature
   *  version are marked due first, so a fresh signature update is picked up too. */
  async rescanNow(auth: AuthContext, raw: unknown): Promise<{ done: number; infected: number; still_pending: number; failed: number; signature_version: string | null; signature_changed: boolean; marked: number }> {
    parse(rescanBody, raw);
    await this.stepUp.require(auth);
    const state = await this.get(auth);
    if (!state.can_edit) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin runs the file scan.' });
    if (!state.malware_scanner_installed) {
      throw new ProblemException(503, 'malware_scan_unavailable', { detail: 'The virus scanner is not installed on this server (tools/install/install-clamav.sh).' });
    }
    if (!state.malware_scan) {
      throw new ProblemException(409, 'invalid_transition', { detail: 'The upload scan is switched off: switch it on first, the retro scan then runs.' });
    }
    return this.storageJobs.scanNow();
  }

  /** Flips the served page policy on this server through the state file the sham-pmis-csp.path unit watches. A failed write reverts the setting and answers 503. */
  private async applyCsp(auth: AuthContext, on: boolean, before: SecurityOptionsDto, after: SecurityOptionsDto): Promise<void> {
    const file = this.config.cspStateFile ?? '/etc/sham/csp-mode';
    try {
      await writeFile(file, on ? 'enforce\n' : 'report-only\n', 'utf8');
    } catch (e) {
      this.log.error(`the page policy mode could not be written to ${file}: ${(e as Error).message}`);
      try {
        await this.one(auth, Prisma.sql`SELECT admin_set_security_options(${before.malware_scan}::boolean, ${before.csp_enforce}::boolean, ${'revert: the page policy switch could not be applied on this server'}::text, ${after.version}::int)`);
      } catch (e2) {
        this.log.error(`the revert of the page policy option failed too: ${(e2 as Error).message}`);
      }
      throw new ServiceUnavailableException('The page policy switch could not be applied on this server, so the setting was not changed. Run the installer again so the policy unit is installed, then retry.');
    }
  }
}
