import { Injectable, Logger } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { DbDoorService } from '../platform/db-door';
import { AI_AUTOMATION_OPS_DEFAULTS, AUTOMATION_SURFACE, BACKGROUND_SERVICES, OPERATIONS_SURFACE } from '../automation-ops/ai-automation-ops.rules';
import { AUTOMATION_OPS, runAutomation } from './automation.dispatch';
import { Design48SurfaceService } from './surface.service';

const AUTOMATION_ITEMS = ["AI-05.01", "AI-05.02", "AI-05.05", "AI-05.09", "AI-05.11", "SYS-09", "INT-05", "SURF-01", "SURF-02", "AI-05.03", "AI-05.04", "AI-05.06", "AI-05.07", "AI-05.08", "AI-05.10", "PLATREV-28", "APPROVED-05", "APPROVED-06"] as const;
const AUTOMATION_SETTINGS_KEY = 'ai48.automation';
const AUTOMATION_DEFAULTS: Record<string, unknown> = { enabled: true, defaultMode: 'simulate', maxActionsPerRun: 20, requireApprovalAbove: 5, dlqAfterAttempts: 5, tickMinutes: 5, maxRunsPerHour: 60, maxRunsPerDay: 500, runTimeoutSeconds: 300, opsMode: 'consult-only', highImpactGate: true, exceptionMaxScope: 'single-action-kind', stuckSlaMinutes: 120, schedulerRegistry: 'job_registry', settingsChangedIntoAutomation: true };
const AUTOMATION_OUT_OF_SCOPE = ["does not run unregistered tools", "automatic mode stays inside approved bounds", "a stopped plan reports what still needs rollback", "never signs, pays, sends externally or deletes (AI-05.10)", "data edits only via the AI-03.16 governed write", "high-impact actions gate in every mode (AI-05.04)", "duplicate pmo_ticks registry is refused (APPROVED-05)"] as const;

/**
 * Persisted automation surface for AI-05.01, AI-05.02, AI-05.05, AI-05.09, AI-05.11, SYS-09, INT-05, SURF-01, SURF-02 on the one
 * shared Design48SurfaceService owner: stored hierarchical settings,
 * scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Design48AutomationService extends Design48SurfaceService {
  constructor(door: DbDoorService, access: AccessService) {
    const log = new Logger(Design48AutomationService.name);
    super(door.underlyingDb(), access, {
      governanceLayer: true,
      group: 'automation', route: 'ai/design48/automation', items: AUTOMATION_ITEMS,
      settingsKey: AUTOMATION_SETTINGS_KEY, defaults: AUTOMATION_DEFAULTS,
      operations: AUTOMATION_OPS, outOfScope: AUTOMATION_OUT_OF_SCOPE, run: runAutomation,
      onTickError: (e: unknown) => log.warn(`automation background tick failed: ${e instanceof Error ? e.message : 'unknown error'}`),
      surfaceExtra: () => ({ automationOps: { defaults: AI_AUTOMATION_OPS_DEFAULTS, backgroundServices: BACKGROUND_SERVICES, automationSurface: AUTOMATION_SURFACE, operationsSurface: OPERATIONS_SURFACE } }),
    });
  }
}
