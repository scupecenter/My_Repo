import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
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
  /** What an administrator must be told: `malware_scan_off` while the scan switch is off, and `csp_report_only` always (the real header is set by the installer, not by this setting). */
  notices: ('malware_scan_off' | 'csp_report_only')[];
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

type Row = Omit<SecurityOptionsDto, 'malware_scanner_installed' | 'notices'>;

/**
 * Settings > Security > Scan and page policy (migration 1370): the upload malware scan and the Content-Security-Policy are options, both OFF by default. OFF for the policy
 * means report-only (browsers report, nothing is blocked); ON means enforce. Every signed-in user reads the state; only a System Admin changes it, with a reason, a step-up and
 * If-Match, and the database audits it (security_options_update). While an option is off, `notices` lists it so the screen can tell an administrator.
 * The scan switch is read by the upload path (`security_option_active('malware_scan')`). The page policy switch only RECORDS the administrator's choice: nothing on the server
 * changes by itself, the nginx header stays as the installer set it (CSP_MODE, see docs/ops/https-headers.md).
 */
@Injectable()
export class SecurityOptionsService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private dto(r: Row): SecurityOptionsDto {
    const notices: SecurityOptionsDto['notices'] = [];
    if (!r.malware_scan) notices.push('malware_scan_off');
    // The page policy switch only records a choice, so the API cannot know the real nginx header. The notice stays until the installer is run with CSP_MODE=enforce and the owner decides to drop it.
    notices.push('csp_report_only');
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
    return this.one(Prisma.sql`SELECT admin_set_security_options(${b.malware_scan}::boolean, ${b.csp_enforce}::boolean, ${b.reason}::text, ${etag}::int) AS r`);
  }

}
