import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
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
  /** The installer applies the page policy mode from Settings (CSP_MODE_FILE is set). Without it the mode is set on the server only. */
  csp_apply_available: boolean;
  /** What an administrator must be told while an option is off. Empty when both are on. */
  notices: ('malware_scan_off' | 'csp_report_only')[];
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

type Row = Omit<SecurityOptionsDto, 'malware_scanner_installed' | 'csp_apply_available' | 'notices'>;

/**
 * Settings > Security > Scan and page policy (migration 1370): the upload malware scan and the Content-Security-Policy are options, both OFF by default. OFF for the policy
 * means report-only (browsers report, nothing is blocked); ON means enforce. Every signed-in user reads the state; only a System Admin changes it, with a reason, a step-up and
 * If-Match, and the database audits it (security_options_update). While an option is off, `notices` lists it so the screen can tell an administrator.
 * The scan switch is read by the upload path (`security_option_active('malware_scan')`). The page policy mode is written to CSP_MODE_FILE, which the installer applies to nginx.
 */
@Injectable()
export class SecurityOptionsService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private dto(r: Row): SecurityOptionsDto {
    const notices: SecurityOptionsDto['notices'] = [];
    if (!r.malware_scan) notices.push('malware_scan_off');
    if (!r.csp_enforce) notices.push('csp_report_only');
    return { ...r, malware_scanner_installed: this.config.scan.mode === 'clamd', csp_apply_available: this.config.cspModeFile !== undefined, notices };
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
    const res = await this.one(Prisma.sql`SELECT admin_set_security_options(${b.malware_scan}::boolean, ${b.csp_enforce}::boolean, ${b.reason}::text, ${etag}::int) AS r`);
    await this.writeCspMode(res.csp_enforce);
    return res;
  }

  /** Writes the mode the installer reads. Only the two fixed words are ever written. A failed write refuses the change (the database change is rolled back with the request). */
  private async writeCspMode(enforce: boolean): Promise<void> {
    const file = this.config.cspModeFile;
    if (!file) return;
    try {
      await mkdir(dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      await writeFile(tmp, `${enforce ? 'enforce' : 'report-only'}\n`, { mode: 0o640 });
      await rename(tmp, file);
    } catch {
      throw new ProblemException(500, 'internal_error', { detail: 'The page policy mode could not be written on the server, so nothing was changed.' });
    }
  }
}
