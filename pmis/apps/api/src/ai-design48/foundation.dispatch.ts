/**
 * Service wiring for the foundation slice (AI-01.05, AI-04.04, AI-11.01,
 * AI-13.04, AI-13.05, SYS-03, SEC-06): one dispatch table the HTTP service
 * calls after the permission check. Pure and deterministic; records arrive
 * RLS-scoped from the caller, no new tables and no new RLS surface.
 */
import {
  DESIGN48_PERMISSIONS, FOUNDATION_DEFAULTS, ToolRegistry, aiBackupPlan, backupDue,
  decideQuarantine, quarantineEscalations, quarantineRecord, resolveSettings,
  scanUntrusted, toolCallAllowed, trainingDataAllowed, trainingPath,
  translationPreserves, visibleInOfficialReport, applyToneProfile,
} from './foundation';
import type { QuarantineRecord, Scope, ToneProfile, ToolContract, UntrustedContent } from './foundation';

type Body = Record<string, unknown>;
const v = <T,>(body: Body, key: string): T => {
  if (!(key in body)) throw new Error(`missing field ${key}`);
  return body[key] as T;
};

export const FOUNDATION_SURFACE = {
  group: 'foundation',
  items: ['AI-01.05', 'AI-04.04', 'AI-11.01', 'AI-13.04', 'AI-13.05', 'SYS-03', 'SEC-06'],
  route: 'ai/design48/foundation',
  module: 'ai',
  permissions: DESIGN48_PERMISSIONS,
  settings: FOUNDATION_DEFAULTS,
  settingsLayers: ['user', 'role', 'project', 'tenant', 'global', 'default'],
  operations: [
    'scan-untrusted', 'tool-call-allowed', 'quarantine-create', 'quarantine-decide',
    'quarantine-visible', 'quarantine-escalations', 'tools-list', 'training-path',
    'training-data-allowed', 'translation-check', 'tone-apply', 'backup-plan',
    'backup-due', 'settings-resolve',
  ],
  outOfScope: ['does not persist quarantine or backup state itself', 'does not bypass permissions or RLS'],
} as const;

/** Operations that change state or approve a decision; the service requires ai edit for these. */
export const FOUNDATION_WRITE_OPS: string[] = ['quarantine-create', 'quarantine-decide'];

export function dispatchFoundation(op: string, body: Body): unknown {
  switch (op) {
    case 'scan-untrusted': return scanUntrusted(v<UntrustedContent>(body, 'content'));
    case 'tool-call-allowed':
      return { allowed: toolCallAllowed(v(body, 'origin'), v<ToolContract>(body, 'tool'), v<Scope>(body, 'scope')) };
    case 'quarantine-create':
      return quarantineRecord(v(body, 'record'), resolveSettings([body.settings as object], FOUNDATION_DEFAULTS));
    case 'quarantine-decide':
      return decideQuarantine(v<QuarantineRecord>(body, 'record'), v(body, 'decision'), v<Scope>(body, 'scope'), v<string>(body, 'now'));
    case 'quarantine-visible':
      return { visible: visibleInOfficialReport(v<string>(body, 'recordId'), v<QuarantineRecord[]>(body, 'quarantine')) };
    case 'quarantine-escalations':
      return { escalations: quarantineEscalations(v<QuarantineRecord[]>(body, 'quarantine'), v<string>(body, 'now')) };
    case 'tools-list': {
      const registry = new ToolRegistry();
      for (const tool of v<ToolContract[]>(body, 'tools')) registry.register(tool);
      return { tools: registry.list(v<Scope>(body, 'scope')) };
    }
    case 'training-path': return trainingPath(v<string>(body, 'role'), v<Record<string, string[]>>(body, 'catalogue'));
    case 'training-data-allowed': return { allowed: trainingDataAllowed(v(body, 'mode')) };
    case 'translation-check':
      return translationPreserves(v<string>(body, 'source'), v<string>(body, 'translated'), (body.glossary as Record<string, string>) ?? {});
    case 'tone-apply': return applyToneProfile(v<ToneProfile>(body, 'profile'), v<string>(body, 'draft'));
    case 'backup-plan': return aiBackupPlan(resolveSettings([body.settings as object], FOUNDATION_DEFAULTS));
    case 'backup-due': return { due: backupDue((body.lastBackup as string | null) ?? null, v<string>(body, 'now')) };
    case 'settings-resolve':
      return resolveSettings(v<Array<object | undefined>>(body, 'layers'), FOUNDATION_DEFAULTS);
    default: throw new Error(`unknown operation ${op}`);
  }
}
