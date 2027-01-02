import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { REPORT_QAL_OPS, runReportQal } from './report-qal.dispatch';
import { Design48SurfaceService } from './surface.service';

const REPORTQAL_ITEMS = ["AI-03.17", "QAL-08", "QAL-19", "QAL-22", "QAL-24", "QAL-25", "QAL-28"] as const;
const REPORTQAL_SETTINGS_KEY = 'ai48.report-qal';
const REPORTQAL_DEFAULTS: Record<string, unknown> = { floatingEnabled: true, excludedSurfaces: ['form', 'map-edit'], transitionMs: 200, reducedMotionMs: 80, maxSuggestions: 8, analyticsRetentionDays: 90 };
const REPORTQAL_OUT_OF_SCOPE = ["an ambiguous request is clarified, never applied to source data silently", "notification approval always shows the full diff", "analytics stores aggregates only, never question content"] as const;

/**
 * Persisted report-qal surface for AI-03.17, QAL-08, QAL-19, QAL-22, QAL-24, QAL-25, QAL-28: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Design48ReportQalService extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      governanceLayer: true,
      group: 'report-qal', route: 'ai/design48/report-qal', items: REPORTQAL_ITEMS,
      settingsKey: REPORTQAL_SETTINGS_KEY, defaults: REPORTQAL_DEFAULTS,
      operations: REPORT_QAL_OPS, outOfScope: REPORTQAL_OUT_OF_SCOPE, run: runReportQal,
    });
  }
}
