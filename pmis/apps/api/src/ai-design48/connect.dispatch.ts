/**
 * Service wiring for the connect slice (AI-07.01, AI-07.04, AI-07.05,
 * AI-14.06, MOB-13, SURF-10): one dispatch table the HTTP service calls
 * after the permission check. Inbound content is untrusted data, triage is
 * a proposal only, voices come from the approved library; no new tables.
 */
import {
  CONNECT_PERMISSIONS, inboundMailGuard, mayTranscribe, meetingArtifacts,
  outOfScopeFor, selectVoice, triageProposal, unifyNotifications, unreadByKind,
  voiceCloneAllowed,
} from './connect';
import type { ApprovedVoice, InboxItem, MeetingConsent, MobileNotification } from './connect';

type Body = Record<string, unknown>;
const v = <T,>(body: Body, key: string): T => {
  if (!(key in body)) throw new Error(`missing field ${key}`);
  return body[key] as T;
};

export const CONNECT_SURFACE = {
  group: 'connect',
  items: ['AI-07.01', 'AI-07.04', 'AI-07.05', 'AI-14.06', 'MOB-13', 'SURF-10'],
  route: 'ai/design48/connect',
  module: 'ai',
  permissions: CONNECT_PERMISSIONS,
  settings: { requireAllConsent: true, voiceCloneAllowed: false },
  operations: [
    'may-transcribe', 'meeting-artifacts', 'triage', 'mail-guard',
    'select-voice', 'notifications', 'out-of-scope',
  ],
  outOfScope: ['does not clone voices', 'inbound mail never invokes tools', 'triage never auto-acts'],
} as const;

export const CONNECT_WRITE_OPS: string[] = [];

export function dispatchConnect(op: string, body: Body): unknown {
  switch (op) {
    case 'may-transcribe':
      return { allowed: mayTranscribe(v<MeetingConsent>(body, 'consent'),
        (body.settings as { requireAllConsent: boolean }) ?? { requireAllConsent: true }) };
    case 'meeting-artifacts':
      return meetingArtifacts(v<Array<{ speaker: string; text: string; at: string }>>(body, 'transcript'));
    case 'triage':
      return triageProposal(v<InboxItem>(body, 'item'), (body.projectKeywords as Record<string, string[]>) ?? {});
    case 'mail-guard': return inboundMailGuard(v<InboxItem>(body, 'item'));
    case 'select-voice':
      return { voice: selectVoice(v<ApprovedVoice[]>(body, 'voices'), v<string>(body, 'voiceId')), cloneAllowed: voiceCloneAllowed() };
    case 'notifications': {
      const items = unifyNotifications(v<MobileNotification[]>(body, 'items'));
      return { items, unreadByKind: unreadByKind(items) };
    }
    case 'out-of-scope': return { surface: v<string>(body, 'surface'), outOfScope: outOfScopeFor(v<string>(body, 'surface')) };
    default: throw new Error(`unknown operation ${op}`);
  }
}
