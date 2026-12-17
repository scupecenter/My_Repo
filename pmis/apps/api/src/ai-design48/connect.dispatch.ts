import {
  inboundMailGuard, mayTranscribe, meetingArtifacts, outOfScopeFor, selectVoice,
  triageProposal, unifyNotifications, unreadByKind, voiceCloneAllowed,
} from './connect';
import type { ApprovedVoice, MobileNotification } from './connect';
import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from './persisted';

const f = (name: string, label_en: string, label_ar: string, type: Ai48Field['type'] = 'text', options?: string[]): Ai48Field =>
  ({ name, label_en, label_ar, type, options });
export const CONNECT_OPS: Ai48Op[] = [
  { op: 'meeting-artifacts', item: 'AI-07.01', write: true, fields: [f('meetingId', 'Meeting id', 'معرف الاجتماع'), f('participants', 'Participants (csv user ids)', 'المشاركون'), f('consentedBy', 'Consented by (csv)', 'الموافقون'), f('transcript', 'Transcript (speaker|at|text per line)', 'التفريغ', 'textarea')] },
  { op: 'triage', item: 'AI-07.04', write: true, fields: [f('subject', 'Subject', 'الموضوع'), f('body', 'Body', 'النص', 'textarea'), f('from', 'From', 'من')] },
  { op: 'mail-guard', item: 'AI-07.05', write: true, fields: [f('subject', 'Subject', 'الموضوع'), f('body', 'Body', 'النص', 'textarea'), f('from', 'From', 'من')] },
  { op: 'select-voice', item: 'AI-14.06', write: true, fields: [f('voiceId', 'Approved voice id', 'معرف الصوت المعتمد')] },
  { op: 'notifications', item: 'MOB-13', write: false, fields: [] },
  { op: 'out-of-scope', item: 'SURF-10', write: false, fields: [f('surface', 'Surface', 'السطح', 'select', ['ask', 'automation', 'ops', 'mobile', 'reports'])] },
];
type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => { const v = b[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`); return v.trim(); };
const csv = (b: Body, k: string): string[] => str(b, k).split(',').map((x) => x.trim()).filter(Boolean);

export async function runConnect(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>): Promise<unknown> {
  const spec = CONNECT_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, spec.write ? 'edit' : 'view');
  switch (op) {
    case 'meeting-artifacts': {
      const consent = { meetingId: str(body, 'meetingId'), noticeShown: true, participants: csv(body, 'participants'), consentedBy: csv(body, 'consentedBy') };
      if (!mayTranscribe(consent, { requireAllConsent: settings.requireAllConsent !== false })) {
        throw new Error('transcription consent/notice not satisfied');
      }
      const transcript = str(body, 'transcript').split('\n').filter(Boolean).map((l) => {
        const [speaker, at, ...rest] = l.split('|').map((x) => x.trim());
        return { speaker: speaker ?? '', at: at ?? '', text: rest.join('|') };
      });
      const artifacts = meetingArtifacts(transcript);
      const record = await store.saveRecord({ item: 'AI-07.01', kind: 'meeting-artifacts', title: consent.meetingId,
        payload: { consent, ...artifacts, tasksNeedHumanApproval: true }, status: 'awaiting-approval',
        links: [{ type: 'meeting', id: consent.meetingId }] });
      return { ...artifacts, record };
    }
    case 'triage': {
      const item = { id: '', subject: str(body, 'subject'), body: str(body, 'body'), from: str(body, 'from') };
      const proposal = triageProposal(item, (settings.projectKeywords as Record<string, string[]>) ?? {});
      const record = await store.saveRecord({ item: 'AI-07.04', kind: 'inbox-triage', title: item.subject,
        payload: { ...proposal, from: item.from, correction: null }, status: 'pending' });
      return { ...proposal, record };
    }
    case 'mail-guard': {
      const item = { id: '', subject: str(body, 'subject'), body: str(body, 'body'), from: str(body, 'from') };
      const guard = inboundMailGuard(item);
      const record = await store.saveRecord({ item: 'AI-07.05', kind: 'mail-guard', title: item.subject,
        payload: { ...guard, from: item.from }, status: guard.instructionSuspected ? 'quarantined' : 'closed' });
      return { ...guard, record };
    }
    case 'select-voice': {
      const voices = (settings.voices as ApprovedVoice[]) ?? [];
      const voice = selectVoice(voices, str(body, 'voiceId'));
      const record = await store.saveRecord({ item: 'AI-14.06', kind: 'voice-selection', title: voice.name,
        payload: { voice, cloneAllowed: voiceCloneAllowed(), generatedLabel: true }, status: 'done' });
      return { voice, cloneAllowed: false, record };
    }
    case 'notifications': {
      const rows = await store.myNotifications(ctx.scope.user_id);
      const items: MobileNotification[] = rows.map((r) => ({
        id: String(r.id), kind: String(r.kind).includes('approval') ? 'approval' : String(r.kind).includes('qc') ? 'qc' : 'result',
        title: settings.lockScreenSensitive === true ? String(r.title) : 'Notification',
        contextRoute: String(r.link ?? '/ai/design48/connect'), createdAt: String(r.created_at), read: Boolean(r.read_at),
      }));
      const unified = unifyNotifications(items);
      return { items: unified, unreadByKind: unreadByKind(unified), quietHours: settings.quietHours ?? null };
    }
    case 'out-of-scope': return { surface: str(body, 'surface'), outOfScope: outOfScopeFor(str(body, 'surface')) };
    default: throw new Error(`unknown operation ${op}`);
  }
}
