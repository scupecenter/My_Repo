/**
 * Item 22: deterministic rule surface only — computes verdicts/drafts/proposals
 * from settings and caller-scoped records. Not an execution engine: every
 * AI-proposal write goes through ProposalExecutor (AiActionsExecutorService)
 * after human approval; can_execute stays false. Queue boundaries:
 * docs/spec/ai-deterministic-rules-and-queues.md.
 */
import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { Design48SurfaceService } from '../ai-design48/surface.service';
import { DbDoorService } from '../platform/db-door';
import { GOV52_OPS, runGov52 } from './governance52.dispatch';

const GOV52_ITEMS = ["PLATREV-01", "PLATREV-02", "PLATREV-03", "PLATREV-05", "AI-01.01", "AI-01.02", "AI-01.03", "AI-01.04", "AI-01.06", "AI-01.07", "AI-01.08", "AI-01.09", "AI-01.10", "AI-04.01", "AI-04.02", "AI-04.03", "AI-04.05", "AI-04.06", "AI-04.07", "AI-12.01", "AI-12.02", "AI-12.03", "AI-12.04", "AI-12.05", "SYS-01", "SYS-02", "SYS-04", "SYS-05", "SYS-06", "SYS-07", "SYS-08", "SYS-10", "SYS-11", "SYS-12", "SYS-13", "SEC-01", "SEC-02", "SEC-03", "SEC-04", "SEC-05", "SEC-07", "SEC-08", "SEC-09", "SEC-10", "SEC-11", "SEC-12", "SURF-03", "SURF-04", "SURF-05", "SURF-06", "SURF-07", "SURF-08"] as const;
const GOV52_SETTINGS_KEY = 'ai48.governance52';
const GOV52_DEFAULTS: Record<string, unknown> = { killSwitch: 'off', latencyAlertMs: 5000, retentionDays: 365, driftAlertPoints: 5, maxQueryRows: 100000, maxQueryCost: 1000, maxFileMb: 50, keyRotationDays: 90, approvedRegions: ['local'], localFirstForSensitive: true, silentFailover: false };
const GOV52_OUT_OF_SCOPE = ['no silent provider or region failover','no automatic QC correction without approval','no raw generated code or query execution','secrets are never stored, hash only','core system functions never depend on AI','a quarantined file or record never enters knowledge or official reports'] as const;

/**
 * Persisted governance52 surface for AI-01.05, AI-04.04, AI-11.01, AI-13.04, AI-13.05, SYS-03, SEC-06: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class AiGovernance52Service extends Design48SurfaceService {
  constructor(door: DbDoorService, access: AccessService) {
    super(door.database(), access, {
      governanceLayer: true,
      group: 'governance52', route: 'ai/governance', items: GOV52_ITEMS,
      settingsKey: GOV52_SETTINGS_KEY, defaults: GOV52_DEFAULTS,
      operations: GOV52_OPS, outOfScope: GOV52_OUT_OF_SCOPE, run: runGov52,
    });
  }
}
