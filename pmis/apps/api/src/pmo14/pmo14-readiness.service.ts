import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { Design48SurfaceService } from '../ai-design48/surface.service';
import { ProblemException } from '../common/problem';
import { DbService } from '../db/db.service';
import { PMO14_OWNER, ownershipErrors } from '../pmo-governance/ownership.rules';
import { PMO14_READINESS_OPS, runPmo14Readiness } from './pmo14-readiness.dispatch';

const PMO14_ITEMS = ['APPROVED-04','APPROVED-08','APPROVED-16','APPROVED-18','APPROVED-25','APPROVED-33','APPROVED-34','APPROVED-35','AI-06.01','AI-06.04','AI-06.05','AI-08.01','PLC-072','PLC-073'] as const;
const PMO14_SETTINGS_KEY = 'ai48.pmo14-readiness';
const PMO14_DEFAULTS: Record<string, unknown> = { enabled: true, killSwitch: false, minConfidence: 0.7, healthWarnBelow: 60, dependencyMaxDepth: 10, readinessRequired: ['grid_power','optical_fiber','materials','permits'], coverageMinPct: 90, changeMaxDays: 30, changeMaxCost: 100000, changeMaxQualityRisk: 70, approvalRequired: true, noTrainingOnCustomerData: true, piiMasking: true, retentionDays: 365, costLimitPerRun: 0, humanReviewBeforeOfficial: true };
const PMO14_OUT_OF_SCOPE = ['no On-Air with missing readiness evidence','AI extraction/classification/photo findings are proposals until human approval','an approved change creates a new baseline and keeps the previous one','silence or timeout is never approval'] as const;

/**
 * Persisted PMO missing-features surface (14 items) in its place on the
 * one shared Design48SurfaceService owner: stored hierarchical settings,
 * scoped records with links/events/audit, notification outbox and a
 * background trigger tick over the ai48 persisted core. Permissions are
 * the real grid (module.action); scope is server-derived in the database
 * doors. No body scope is trusted, settings save/rollback keep their
 * admin.settings administer guard, and no operation approves, activates
 * or makes AI output official on its own.
 */
@Injectable()
export class Pmo14ReadinessService extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      group: 'pmo14-readiness', route: 'ai/design48/pmo14', items: PMO14_ITEMS,
      settingsKey: PMO14_SETTINGS_KEY, defaults: PMO14_DEFAULTS,
      operations: PMO14_READINESS_OPS, outOfScope: PMO14_OUT_OF_SCOPE, run: runPmo14Readiness,
      settingsGuard: (ctx, action) => {
        if (!ctx.scope.is_admin && !ctx.grants.includes('admin.settings.administer')) {
          throw new ProblemException(403, 'action_forbidden', { detail: `You need administer on admin.settings to ${action} pmo14-readiness settings.` });
        }
      },
    });
    // One pmo14 owner (999990): this surface is an interface of PMO14_OWNER,
    // never a second writer; a conflicting claim fails construction.
    const ownership = ownershipErrors([
      { concern: 'pmo14', module: PMO14_OWNER, access: 'write' }]);
    if (ownership.length) throw new Error(ownership.join(', '));
  }
}
