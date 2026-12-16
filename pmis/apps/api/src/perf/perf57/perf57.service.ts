import { Injectable } from '@nestjs/common';
import { AccessService } from '../../access/access.service';
import { Design48SurfaceService } from '../../ai-design48/surface.service';
import { DbService } from '../../db/db.service';
import { PERF57_STORE_CONFIG } from './persisted';
import { PERF57_OPS, runPerf57 } from './perf57.dispatch';

const PERF57_ITEMS = ['PERF-05', 'PERF-07'] as const;
const PERF57_SETTINGS_KEY = 'perf57.measure';
const PERF57_DEFAULTS: Record<string, unknown> = { minProjects: 1000, minSites: 1000, minSamples: 30, regressionRatioPercent: 150, regressionMinDeltaMs: 100, bundleRegressionRatioPercent: 110, bundleMinDeltaKb: 50, alertChannels: ['in_app'], nplus1Threshold: 5, maxQueriesPerRequest: 100, maxDbMsPerRequest: 2000, budgetMode: 'warn', logSensitiveValues: false, retentionDays: 365 };
const PERF57_OUT_OF_SCOPE = ['no general cache','no optimistic update','no AI streaming','no speculative index without proven slow-query evidence','sensitive parameter values are never logged or stored','budget enforcement only from stored settings after a measured baseline','a measurement below thousands-of-projects/sites scale never proves the large-data claim'] as const;

/**
 * Persisted perf57 measurement surface (PERF-05/PERF-07) in its place beside
 * the api-perf settings: stored hierarchical settings, scoped measurement and
 * N+1 records with links/events/audit, notification outbox and a background
 * trigger tick. Permissions are the real grid (admin.settings); scope is
 * server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Perf57MeasureService extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      group: 'perf57', route: 'pmo/settings/perf57', items: PERF57_ITEMS,
      settingsKey: PERF57_SETTINGS_KEY, defaults: PERF57_DEFAULTS,
      operations: PERF57_OPS, outOfScope: PERF57_OUT_OF_SCOPE, run: runPerf57,
      storeConfig: PERF57_STORE_CONFIG, grantPrefix: null, surfaceLabel: 'perf57 measure',
      tickGrant: 'admin.settings.edit',
      tickDetail: 'You need edit on admin.settings to run the trigger tick.',
    });
  }
}
