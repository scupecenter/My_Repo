import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { DOMAIN_OPS, runDomain } from './domain.dispatch';
import { Design48SurfaceService } from './surface.service';

const DOMAIN_ITEMS = ["AI-06.02", "AI-06.03", "AI-06.06", "AI-08.02", "AI-08.03", "AI-08.04", "AI-08.05", "AI-09.01", "AI-09.03", "AI-09.05", "AI-10.02"] as const;
const DOMAIN_SETTINGS_KEY = 'ai48.domain';
const DOMAIN_DEFAULTS: Record<string, unknown> = { ocrConfidenceThreshold: 0.85, obligationWarnDays: 30, photoGpsToleranceKm: 0.5, matchTolerance: 0.01, coverageSource: 'sites table' };
const DOMAIN_OUT_OF_SCOPE = ["AI explains GIS results, it does not compute coverage linguistically", "no contract obligation is alerted before human approval", "no purchase approval or payment by AI"] as const;

/**
 * Persisted domain surface for AI-06.02, AI-06.03, AI-06.06, AI-08.02, AI-08.03, AI-08.04, AI-08.05, AI-09.01, AI-09.03, AI-09.05, AI-10.02 on the one
 * shared Design48SurfaceService owner: stored hierarchical settings,
 * scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Design48DomainService extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      governanceLayer: true,
      group: 'domain', route: 'ai/design48/domain', items: DOMAIN_ITEMS,
      settingsKey: DOMAIN_SETTINGS_KEY, defaults: DOMAIN_DEFAULTS,
      operations: DOMAIN_OPS, outOfScope: DOMAIN_OUT_OF_SCOPE, run: runDomain,
    });
  }
}
