import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { applyContext, contextFromRequest } from '../common/context';
import { ProblemException, problems } from '../common/problem';
import { DbDoorService } from '../platform/db-door';
import { BackupActivationService } from './backup-activation.service';

/**
 * Pre-upload gate for POST /settings/backup/restore/run only. Guards run before
 * interceptors in Nest, so this refusal lands before FileInterceptor streams the
 * archive (up to 2 GB) to a temporary file: a caller without edit on admin.settings,
 * a missing CREATEDB grant, or a drill already running is refused before any upload
 * byte is accepted, with the same remedy text the in-service check answers.
 * restore/test is deliberately not guarded: verifying an archive needs no CREATEDB.
 *
 * Guards also run before the request transaction exists, so the permission judgement
 * is the database's own app_actor_is_admin in a short transaction carrying the
 * signed-in actor's verified context (the LicenseModuleGuard pattern), never a
 * cached flag. The service re-checks permission and capability inside the request
 * at drill creation, so a grant withdrawn between this gate and the drill still
 * refuses cleanly and the live database is never touched.
 */
@Injectable()
export class RestoreDrillGuard implements CanActivate {
  constructor(
    private readonly activation: BackupActivationService,
    private readonly door: DbDoorService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const auth = req.auth;
    if (!auth) throw problems.unauthenticated();
    const allowed = await this.door.isAdminInOwnTransaction(
      async (tx) => {
        await applyContext(tx, { ...contextFromRequest(req, auth), userId: auth.user.id });
      },
      'admin.settings',
      'edit',
    );
    if (!allowed) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'You need edit on admin.settings.' });
    }
    await this.activation.assertRestoreDrillReady();
    return true;
  }
}
