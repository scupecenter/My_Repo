import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '../generated/prisma/client';
import { ProblemException } from '../common/problem';
import { DbService } from '../db/db.service';

export const LICENSE_MODULE_KEY = 'license_module';
/** Mark a feature entry point as belonging to a licensed module, e.g. @LicenseModule('pmo'). */
export const LicenseModule = (module: string) => SetMetadata(LICENSE_MODULE_KEY, module);

/**
 * The license module gate, wired as a global guard: undecorated routes pass
 * untouched; a decorated route asks license_gate_check (9968), the same
 * judgement the seat trigger and license_module_allowed use. It refuses only
 * when a vendor-signed license is installed, protection enforcement is on
 * (sales.protection) and the module is not in the signed list (or the license
 * expired past grace); no signed license and an empty module list license
 * everything. license_module_gate is the raising database door for writers;
 * the guard uses the non-raising check so it can answer 403 itself.
 */
@Injectable()
export class LicenseModuleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: DbService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const module = this.reflector.getAllAndOverride<string>(LICENSE_MODULE_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!module) return true;
    const rows = await this.db.tx.$queryRaw<{ j: { allowed?: boolean; reason?: string | null } }[]>(
      Prisma.sql`SELECT public.license_gate_check('module', ${module}::text) AS j`);
    if (rows[0]?.j?.allowed === false) {
      throw new ProblemException(403, 'license_module_not_licensed', {
        detail: `The '${module}' module is not included in this installation's license.`,
        extra: { module, reason: rows[0]?.j?.reason ?? 'module_not_licensed' },
      });
    }
    return true;
  }
}

