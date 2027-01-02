import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { DbDoorService } from '../platform/db-door';
import { REPORT22_OPS, runReport22 } from './report22.dispatch';
import { Design48SurfaceService } from './surface.service';

const REPORT22_ITEMS = ['PLATREV-08','AI-11.02','AI-13.01','AI-13.02','AI-13.03','AI-13.06','AI-13.07','AI-13.08','AI-13.09','AI-13.10','ASK-01','ASK-02','ASK-03','ASK-04','ASK-05','ASK-06','ASK-07','ASK-08','ASK-09','ASK-10','ASK-11','ASK-12','INT-01','INT-02','INT-03','INT-04','INT-06','INT-07','INT-08'] as const;
const REPORT22_SETTINGS_KEY = 'ai48.report22';
const REPORT22_DEFAULTS: Record<string, unknown> = { enabled: true, staleSourceHours: 24, queryBudgetRows: 100000, limits: { maxRecordsPerOperation: 10000, maxRecordsPerDay: 100000, allowedFields: 'all permitted fields', forbiddenFields: [] }, officialTemplates: [] };
const REPORT22_OUT_OF_SCOPE = ["report approval is never data approval: publish and approve_data are separate grants","a proposed data edit is only a diff awaiting approve_data; nothing edits source data silently or directly","a share recipient sees data under their own scope, never the sender scope","hypotheses and forecasts are labelled, never presented as facts or a single misleading number"] as const;

/**
 * Persisted report22 surface for AI-03.01..16 and PLATREV-20/21/23/24/25/30
 * on the one shared Design48SurfaceService owner: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Design48Report22Service extends Design48SurfaceService {
  constructor(door: DbDoorService, access: AccessService) {
    super(door.database(), access, {
      governanceLayer: true,
      group: 'report22', route: 'ai/design48/report22', items: REPORT22_ITEMS,
      settingsKey: REPORT22_SETTINGS_KEY, defaults: REPORT22_DEFAULTS,
      operations: REPORT22_OPS, outOfScope: REPORT22_OUT_OF_SCOPE, run: runReport22,
    });
  }
}
