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
 * untouched; a decorated route asks the license_module_gate door (9935).
 * Enforcement is off by default (sales.entitlements enforce_modules) and an
 * empty licensed-module list licenses everything, so this refuses only an
 * enforced, unlisted module.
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
    const rows = await this.db.tx.$queryRaw<{ j: { allowed?: boolean } }[]>(
      Prisma.sql`SELECT public.license_module_gate(${module}::text) AS j`);
    if (rows[0]?.j?.allowed === false) {
      throw new ProblemException(403, 'license_module_not_licensed', {
        detail: `The '${module}' module is not included in this installation's license.`,
        extra: { module },
      });
    }
    return true;
  }
}
