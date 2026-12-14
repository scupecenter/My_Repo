/**
 * Service wiring for the automation slice (AI-05.01, AI-05.02, AI-05.05,
 * AI-05.09, AI-05.11, SYS-09, INT-05, SURF-01, SURF-02): one dispatch table
 * the HTTP service calls after the permission check. Execution stays inside
 * registered tools and approved bounds; no new tables, no new RLS surface.
 */
import {
  AUTOMATION_PERMISSIONS, AUTOMATION_SURFACE, OPS_SURFACE, conditionsMet,
  dispatchAction, opsProgress, promoteMode, runAutomation, stopAutomation,
  stopOpsPlan, validateAutomation,
} from './automation';
import type { AutomationAction, AutomationDefinition, OpsPlan, RunLog, RunMode } from './automation';

type Body = Record<string, unknown>;
const v = <T,>(body: Body, key: string): T => {
  if (!(key in body)) throw new Error(`missing field ${key}`);
  return body[key] as T;
};

export const AUTOMATION_GROUP_SURFACE = {
  group: 'automation',
  items: ['AI-05.01', 'AI-05.02', 'AI-05.05', 'AI-05.09', 'AI-05.11', 'SYS-09', 'INT-05', 'SURF-01', 'SURF-02'],
  route: 'ai/design48/automation',
  module: 'ai',
  permissions: AUTOMATION_PERMISSIONS,
  settings: { defaultMode: 'simulate', promotionRequiresApproval: true, idempotencyRequired: true },
  surface: { automation: AUTOMATION_SURFACE, ops: OPS_SURFACE },
  operations: [
    'validate', 'promote-mode', 'conditions-met', 'run', 'stop',
    'ops-progress', 'ops-stop', 'dispatch-action',
  ],
  outOfScope: ['does not run unregistered tools', 'does not exceed approved bounds', 'does not approve its own plan'],
} as const;

export const AUTOMATION_WRITE_OPS: string[] = ['promote-mode', 'run', 'stop', 'ops-stop', 'dispatch-action'];

export function dispatchAutomation(op: string, body: Body): unknown {
  switch (op) {
    case 'validate':
      return { errors: validateAutomation(v<AutomationDefinition>(body, 'definition'), v<string[]>(body, 'registeredTools')) };
    case 'promote-mode':
      return promoteMode(v<AutomationDefinition>(body, 'definition'), v<RunMode>(body, 'next'),
        body.approval as { by: string; at: string; note: string } | undefined);
    case 'conditions-met':
      return { met: conditionsMet(v<AutomationDefinition>(body, 'definition'), v<Record<string, unknown>>(body, 'event')) };
    case 'run':
      return runAutomation(v<AutomationDefinition>(body, 'definition'), v<Record<string, unknown>>(body, 'event'),
        v<string>(body, 'idempotencyKey'), (body.priorRuns as RunLog[]) ?? [], v<string>(body, 'now'));
    case 'stop': return stopAutomation(v<AutomationDefinition>(body, 'definition'));
    case 'ops-progress': return opsProgress(v<OpsPlan>(body, 'plan'), v<string>(body, 'now'));
    case 'ops-stop': return stopOpsPlan(v<OpsPlan>(body, 'plan'));
    case 'dispatch-action':
      return dispatchAction(v(body, 'origin'), v<AutomationAction>(body, 'action'),
        { approved: body.approved === true, writeTool: body.writeTool === true });
    default: throw new Error(`unknown operation ${op}`);
  }
}
