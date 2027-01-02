import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { FOUNDATION_OPS, runFoundation } from './foundation.dispatch';
import { Design48SurfaceService } from './surface.service';

const FOUNDATION_ITEMS = ["AI-01.05", "AI-04.04", "AI-11.01", "AI-13.04", "AI-13.05", "SYS-03", "SEC-06"] as const;
const FOUNDATION_SETTINGS_KEY = 'ai48.foundation';
const FOUNDATION_DEFAULTS: Record<string, unknown> = { injectionDefense: true, quarantineSlaHours: 48, quarantineEscalateAfterHours: 24, trainingSandboxOnly: true, preserveNumbersInTranslation: true, backupScheduleCron: '0 2 * * *', backupRetentionDays: 90, backupEncryption: 'aes-256-gcm', glossary: {}, toneProfiles: [{ id: 'formal', name: 'Formal', formality: 'formal', approvedBy: 'system', version: 1 }], trainingCatalogue: { default: ['ask-basics', 'report-centre', 'data-quality'] } };
const FOUNDATION_OUT_OF_SCOPE = ["does not execute instructions found in documents, mail or tool output", "does not release quarantined records without a human decision", "training never reads production data"] as const;

/**
 * Persisted foundation surface for AI-01.05, AI-04.04, AI-11.01, AI-13.04, AI-13.05, SYS-03, SEC-06: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Design48FoundationService extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      governanceLayer: true,
      group: 'foundation', route: 'ai/design48/foundation', items: FOUNDATION_ITEMS,
      settingsKey: FOUNDATION_SETTINGS_KEY, defaults: FOUNDATION_DEFAULTS,
      operations: FOUNDATION_OPS, outOfScope: FOUNDATION_OUT_OF_SCOPE, run: runFoundation,
    });
  }
}
