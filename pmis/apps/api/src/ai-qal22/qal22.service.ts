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
import { QAL22_OPS, runQal22 } from './qal22.dispatch';

const QAL22_ITEMS = ["QAL-01", "QAL-02", "QAL-03", "QAL-04", "QAL-05", "QAL-06", "QAL-07", "QAL-09", "QAL-10", "QAL-11", "QAL-12", "QAL-13", "QAL-14", "QAL-15", "QAL-16", "QAL-17", "QAL-18", "QAL-20", "QAL-21", "QAL-23", "QAL-26", "QAL-27"] as const;
const QAL22_SETTINGS_KEY = 'ai48.qal22';
const QAL22_DEFAULTS: Record<string, unknown> = { appearanceMode: 'full', headerLabel: 'label', floatingAllowed: true, panelWidthPx: 400, suggestionDensity: 4, maxSelection: 50, contextTtlSeconds: 300, shortcutSearch: 'ctrl+k', shortcutAsk: 'ctrl+shift+k', transitionMs: 200, reducedMotionMs: 80, channels: { web: true, connect: true, mobile: true, voice: true }, excludedSurfaces: ['form', 'map-edit'] };
const QAL22_OUT_OF_SCOPE = ['no marketing suggestions in work screens','no hidden context affects an answer','no floating Ask over forms, map editing or a primary floating action','the panel never auto-opens','button visibility never grants a right; no new permission','sensitive fields never enter the context envelope'] as const;

/**
 * Persisted qal22 surface for AI-01.05, AI-04.04, AI-11.01, AI-13.04, AI-13.05, SYS-03, SEC-06: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class AiQal22Service extends Design48SurfaceService {
  constructor(door: DbDoorService, access: AccessService) {
    super(door.database(), access, {
      governanceLayer: true,
      group: 'qal22', route: 'ai/qal', items: QAL22_ITEMS,
      settingsKey: QAL22_SETTINGS_KEY, defaults: QAL22_DEFAULTS,
      operations: QAL22_OPS, outOfScope: QAL22_OUT_OF_SCOPE, run: runQal22,
    });
  }
}
