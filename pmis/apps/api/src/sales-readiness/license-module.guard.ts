import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Prisma } from '../generated/prisma/client';
import { applyContext, contextFromRequest } from '../common/context';
import type { AuthContext } from '../common/auth.types';
import { ProblemException } from '../common/problem';
import { DbService } from '../db/db.service';
import { licenseModuleForPath } from './license-entitlements.rules';

export const LICENSE_MODULE_KEY = 'license_module';
/** Mark a feature entry point as belonging to a licensed module, e.g. @LicenseModule('pmo'). */
export const LicenseModule = (module: string) => SetMetadata(LICENSE_MODULE_KEY, module);

/**
 * The license module gate, wired as a global guard. Every request is judged
 * through the one central route map (licenseModuleForPath): a licensed
 * feature route (the PMO and Connect surfaces) asks license_gate_check
 * (9968) whether or not its controller carries a decorator, so there is no
 * undecorated side path; an explicit @LicenseModule decorator wins over the
 * map. Core, settings, admin and sales-readiness routes are not in the map
 * and pass untouched, so existing data, the settings screens and the license
 * import door keep working. Reads are never refused either: GET, HEAD and
 * OPTIONS pass untouched whatever the license says, because the gate refuses
 * only new use (writes) of a licensed module — existing data stays readable
 * after expiry past grace or for an unlisted module. The judgement is the same
 * judgement the seat trigger and license_module_allowed use. It refuses only
 * when a vendor-signed license is installed, protection enforcement is on
 * (sales.protection) and the module is not in the signed list (or the license
 * expired past grace); no signed license and an empty module list license
 * everything. license_module_gate is the raising database door for writers;
 * the guard uses the non-raising check so it can answer 403 itself.
 *
 * A refusal is recorded (protection_events gate_refused, audited, notified
 * centrally under notify_on_gate) before the 403 is thrown. Guards run before
 * the request transaction exists, so the guard opens its own short
 * transaction carrying the signed-in actor's verified context
 * (contextFromRequest + userId, app_begin) and commits the record there; the
 * 403 then cannot roll it back. Recording is best effort: a recording failure
 * never turns the refusal into a pass or a 500.
 */
@Injectable()
export class LicenseModuleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: DbService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { auth?: AuthContext }>();
    // New use only: a read (GET/HEAD/OPTIONS) is never refused by the module
    // gate, even for an unlisted module or after expiry past grace.
    const method = (req.method ?? '').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
    const module =
      this.reflector.getAllAndOverride<string>(LICENSE_MODULE_KEY, [ctx.getHandler(), ctx.getClass()]) ??
      licenseModuleForPath(req.path ?? req.url ?? '');
    if (!module) return true;
    const auth = req.auth;
    let gate: { allowed?: boolean; reason?: string | null } | undefined;
    if (auth) {
      gate = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, { ...contextFromRequest(req, auth), userId: auth.user.id });
        const rows = await tx.$queryRaw<{ j: { allowed?: boolean; reason?: string | null } }[]>(
          Prisma.sql`SELECT public.license_gate_check('module', ${module}::text) AS j`);
        const j = rows[0]?.j;
        if (j?.allowed === false) {
          try {
            await tx.$queryRaw(
              Prisma.sql`SELECT public.protection_record_event('gate_refused'::text,
                ${`Module '${module}' refused: ${j.reason ?? 'module_not_licensed'}.`}::text, ${null}::text) AS j`);
          } catch {
            /* the refusal stands even if recording fails */
          }
        }
        return j;
      });
    } else {
      const rows = await this.db.tx.$queryRaw<{ j: { allowed?: boolean; reason?: string | null } }[]>(
        Prisma.sql`SELECT public.license_gate_check('module', ${module}::text) AS j`);
      gate = rows[0]?.j;
    }
    if (gate?.allowed === false) {
      throw new ProblemException(403, 'license_module_not_licensed', {
        detail: `The '${module}' module is not included in this installation's license.`,
        extra: { module, reason: gate.reason ?? 'module_not_licensed' },
      });
    }
    return true;
  }
}
