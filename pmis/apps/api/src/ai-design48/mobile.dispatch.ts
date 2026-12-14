/**
 * Service wiring for the mobile slice (MOB-02, MOB-04, MOB-09, MOB-10,
 * MOB-11, MOB-16, MOB-18, SURF-09): one dispatch table the HTTP service
 * calls after the permission check. Mobile writes are reviewable diffs,
 * offline conflicts go to review, admin wipe needs a second approval;
 * no new tables, no new RLS surface.
 */
import {
  DEVICE_ACCEPTANCE_MATRIX, MOBILE_ADMIN_SURFACE, MOBILE_PERMISSIONS,
  MOBILE_SECURITY_DEFAULTS, adminActionAllowed, deviceAcceptanceComplete,
  mobileAutomationAction, mobileCaptureReview, mobileOpsRequest,
  mobileWriteProposal, offlineReadLabel, offlineSync, sessionState,
} from './mobile';
import type { MobileAutomation, MobileWriteKind, OfflineDraft } from './mobile';

type Body = Record<string, unknown>;
const v = <T,>(body: Body, key: string): T => {
  if (!(key in body)) throw new Error(`missing field ${key}`);
  return body[key] as T;
};

export const MOBILE_SURFACE = {
  group: 'mobile',
  items: ['MOB-02', 'MOB-04', 'MOB-09', 'MOB-10', 'MOB-11', 'MOB-16', 'MOB-18', 'SURF-09'],
  route: 'ai/design48/mobile',
  module: 'ai',
  permissions: MOBILE_PERMISSIONS,
  settings: MOBILE_SECURITY_DEFAULTS,
  surface: { admin: MOBILE_ADMIN_SURFACE, deviceAcceptance: DEVICE_ACCEPTANCE_MATRIX },
  operations: [
    'write-proposal', 'capture-review', 'automation-action', 'ops-request',
    'offline-label', 'offline-sync', 'session-state', 'device-acceptance', 'admin-action',
  ],
  outOfScope: ['does not apply mobile writes without approval', 'does not wipe without second approval'],
} as const;

export const MOBILE_WRITE_OPS: string[] = ['automation-action', 'ops-request', 'admin-action'];

export function dispatchMobile(op: string, body: Body): unknown {
  switch (op) {
    case 'write-proposal':
      return mobileWriteProposal(v<MobileWriteKind>(body, 'kind'), v<string>(body, 'source'), v<string>(body, 'proposed'));
    case 'capture-review':
      return mobileCaptureReview(v(body, 'capture'));
    case 'automation-action':
      return mobileAutomationAction(v<MobileAutomation>(body, 'automation'), v(body, 'action'), body.approved === true);
    case 'ops-request': return mobileOpsRequest(v<string>(body, 'goal'), v<string[]>(body, 'planTasks'));
    case 'offline-label': return offlineReadLabel(v<string>(body, 'fetchedAt'), v<string>(body, 'now'));
    case 'offline-sync':
      return offlineSync(v<OfflineDraft[]>(body, 'drafts'), (body.serverVersions as Record<string, number>) ?? {});
    case 'session-state':
      return { state: sessionState(v<string>(body, 'lastAuthAt'), v<string>(body, 'now')) };
    case 'device-acceptance':
      return { complete: deviceAcceptanceComplete(v<Array<{ check: string; passed: boolean; realDevice: boolean }>>(body, 'results')) };
    case 'admin-action':
      return { allowed: adminActionAllowed(v<string>(body, 'action'), v<string[]>(body, 'permissions'), body.secondApproval === true) };
    default: throw new Error(`unknown operation ${op}`);
  }
}
