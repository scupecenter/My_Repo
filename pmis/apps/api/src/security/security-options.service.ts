import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';

const putBody = z.object({
  malware_scan: z.boolean(),
  csp_enforce: z.boolean(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface SecurityOptionsDto {
  malware_scan: boolean;
  csp_enforce: boolean;
  /** clamd is configured on the server (MALWARE_SCAN=clamd). Without it the scan switch has nothing to turn on. */
  malware_scanner_installed: boolean;
  /** What an administrator must be told: `malware_scan_off` while the scan switch is off, `csp_report_only` while the policy enforcement is off. */
  notices: ('malware_scan_off' | 'csp_report_only')[];
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

type Row = Omit<SecurityOptionsDto, 'malware_scanner_installed' | 'notices'>;

/**
 * Settings > Security > Scan and page policy (migration 1121): the upload malware scan and the Content-Security-Policy are options: the scan is OFF by default, the policy is ON (enforce) by default. OFF for the policy
 * means report-only (browsers report, nothing is blocked); ON means enforce. Every signed-in user reads the state; only a System Admin changes it, with a reason, a step-up and
 * If-Match, and the database audits it (security_options_update). While an option is off, `notices` lists it so the screen can tell an administrator.
 * The scan switch is read by the upload path (`security_option_active('malware_scan')`). The page policy switch flips the served header on this server: the chosen mode is
 * written to the state file (CSP_STATE_FILE, default /etc/gsdn-pmis/csp-mode) and the systemd unit sham-pmis-csp.path applies it to the nginx include (see
 * docs/ops/https-headers.md). A failed apply reverts the setting and answers 503.
 */
@Injectable()
export class SecurityOptionsService {
  private readonly log = new Logger('SecurityOptions');

  constructor(private readonly db: DbService, private readonly stepUp: StepUpService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private dto(r: Row): SecurityOptionsDto {
    const notices: SecurityOptionsDto['notices'] = [];
    if (!r.malware_scan) notices.push('malware_scan_off');
    if (!r.csp_enforce) notices.push('csp_report_only');
    return { ...r, malware_scanner_installed: this.config.scan.mode === 'clamd', notices };
  }

  private async one(sql: Prisma.Sql): Promise<SecurityOptionsDto> {
    const rows = await this.db.tx.$queryRaw<{ r: Row }[]>(sql);
    return this.dto(rows[0]!.r);
  }

  get(): Promise<SecurityOptionsDto> {
    return this.one(Prisma.sql`SELECT security_options_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<SecurityOptionsDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const before = await this.get();
    const r = await this.one(Prisma.sql`SELECT admin_set_security_options(${b.malware_scan}::boolean, ${b.csp_enforce}::boolean, ${b.reason}::text, ${etag}::int) AS r`);
    if (b.csp_enforce !== before.csp_enforce) await this.applyCsp(b.csp_enforce, before, r);
    return r;
  }

  /** Flips the served page policy on this server through the state file the sham-pmis-csp.path unit watches. A failed write reverts the setting and answers 503. */
  private async applyCsp(on: boolean, before: SecurityOptionsDto, after: SecurityOptionsDto): Promise<void> {
    const file = this.config.cspStateFile ?? '/etc/gsdn-pmis/csp-mode';
    try {
      await writeFile(file, on ? 'enforce\n' : 'report-only\n', 'utf8');
    } catch (e) {
      this.log.error(`the page policy mode could not be written to ${file}: ${(e as Error).message}`);
      try {
        await this.one(Prisma.sql`SELECT admin_set_security_options(${before.malware_scan}::boolean, ${before.csp_enforce}::boolean, ${'revert: the page policy switch could not be applied on this server'}::text, ${after.version}::int)`);
      } catch (e2) {
        this.log.error(`the revert of the page policy option failed too: ${(e2 as Error).message}`);
      }
      throw new ServiceUnavailableException('The page policy switch could not be applied on this server, so the setting was not changed. Run the installer again so the policy unit is installed, then retry.');
    }
  }
}
