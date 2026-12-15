import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { Design48SurfaceService } from '../ai-design48/surface.service';
import { ProblemException } from '../common/problem';
import { DbService } from '../db/db.service';
import { HUB_OPS, runHub } from './hub.dispatch';
import { HUB_DEFAULTS } from './hub.rules';

const HUB_ITEMS = ['APPROVED-12','PLATREV-26'] as const;
const HUB_SETTINGS_KEY = 'engines.hub';
const HUB_OUT_OF_SCOPE = ['no second calendar/comments/data-quality engine','connectors stay off by default and are never enabled by monitoring','dead-letter replay is never automatic and needs idempotency + human decision','silence or timeout is never approval'] as const;

/**
 * Engines-hub completion surface in its place (APPROVED-12 unify
 * calendar/comments/data-quality + PLATREV-26 integration-hub monitoring):
 * stored hierarchical settings, scoped records with links/events/audit,
 * notification outbox and a background trigger tick over the persisted core.
 * Permissions are the real grid (quality / admin.settings); scope is
 * server-derived in the database doors. No body scope is trusted, and no
 * operation enables a connector or replays a dead letter on its own.
 */
@Injectable()
export class HubService extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      group: 'engines-hub', route: 'settings/engines-hub', items: HUB_ITEMS,
      settingsKey: HUB_SETTINGS_KEY, defaults: HUB_DEFAULTS,
      operations: HUB_OPS, outOfScope: HUB_OUT_OF_SCOPE,
      run: (_store, _ctx, op, body, settings) => Promise.resolve(runHub(op, body, settings)),
      itemMax: 20,
      tickGrant: 'admin.settings.administer',
      tickDetail: 'You need administer on admin.settings to run the trigger tick.',
      settingsGuard: (ctx, action) => {
        if (!ctx.scope.is_admin && !ctx.grants.includes('admin.settings.administer')) {
          throw new ProblemException(403, 'action_forbidden', { detail: `You need administer on admin.settings to ${action} engines-hub settings.` });
        }
      },
    });
  }
}
