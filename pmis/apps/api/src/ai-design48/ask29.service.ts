import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { ASK29_OPS, runAsk29 } from './ask29.dispatch';
import { Design48SurfaceService } from './surface.service';

const ASK29_ITEMS = ['PLATREV-08','AI-11.02','AI-13.01','AI-13.02','AI-13.03','AI-13.06','AI-13.07','AI-13.08','AI-13.09','AI-13.10','ASK-01','ASK-02','ASK-03','ASK-04','ASK-05','ASK-06','ASK-07','ASK-08','ASK-09','ASK-10','ASK-11','ASK-12','INT-01','INT-02','INT-03','INT-04','INT-06','INT-07','INT-08'] as const;
const ASK29_SETTINGS_KEY = 'ai48.ask29';
const ASK29_DEFAULTS: Record<string, unknown> = { enabled: true, contractVersion: '1.0', supportedVersions: ['1.0', '0.9'], retentionDays: 90, streaming: true, clarifyDefaultAllowed: true, feedbackEnabled: true, accessibility: { minContrast: 4.5, fontScale: 1 }, glossary: {}, officialTemplates: [] };
const ASK29_OUT_OF_SCOPE = ["Ask does not compute numbers or enforce permissions in the UI; the backend does","drafts and proposals never send, sign, pay or edit source data without their governed approval path","no direct model, database or domain-service call from the UI; the orchestrator only","feedback and traces never change business data"] as const;

/**
 * Persisted ask29 surface for AI-07.01, AI-07.04, AI-07.05, AI-14.06, MOB-13, SURF-10: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Design48Ask29Service extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      governanceLayer: true,
      group: 'ask29', route: 'ai/design48/ask29', items: ASK29_ITEMS,
      settingsKey: ASK29_SETTINGS_KEY, defaults: ASK29_DEFAULTS,
      operations: ASK29_OPS, outOfScope: ASK29_OUT_OF_SCOPE, run: runAsk29,
    });
  }
}
