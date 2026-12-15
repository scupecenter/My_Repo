/**
 * AI design-only completion slice (meetings/mail/voice/notifications):
 * AI-07.01, AI-07.04, AI-07.05, AI-14.06, MOB-13, SURF-10.
 * Untrusted inbound content is data, never instructions.
 */
export const CONNECT_PERMISSIONS = [
  'ai.meetings.transcribe', 'ai.inbox.triage', 'ai.voice.use', 'ai.notifications.read',
] as const;

// AI-07.01 meeting transcription only with participant consent/notice per settings.
export interface MeetingConsent { meetingId: string; noticeShown: boolean; consentedBy: string[]; participants: string[] }
export function mayTranscribe(consent: MeetingConsent, settings: { requireAllConsent: boolean }): boolean {
  if (!consent.noticeShown) return false;
  if (settings.requireAllConsent) return consent.participants.every((p) => consent.consentedBy.includes(p));
  return consent.consentedBy.length > 0;
}
export interface MeetingArtifact { decisions: Array<{ text: string; citation: string }>; tasks: Array<{ title: string; ownerId?: string; citation: string }> }
export function meetingArtifacts(transcript: Array<{ speaker: string; text: string; at: string }>): MeetingArtifact {
  const decisions: MeetingArtifact['decisions'] = []; const tasks: MeetingArtifact['tasks'] = [];
  for (const line of transcript) {
    if (/(decided|agreed|قررنا|اتفقنا)/i.test(line.text)) decisions.push({ text: line.text, citation: `${line.speaker}@${line.at}` });
    if (/(action:|task:|مهمة:)/i.test(line.text)) tasks.push({ title: line.text, citation: `${line.speaker}@${line.at}` });
  }
  return { decisions, tasks };
}
// AI-07.04 inbox triage as proposal only (priority/topic/project), never auto-action.
export interface InboxItem { id: string; subject: string; body: string; from: string }
export function triageProposal(item: InboxItem, projectKeywords: Record<string, string[]>): { priority: 'high' | 'normal' | 'low'; topic: string; projectId?: string; proposalOnly: true } {
  const text = `${item.subject} ${item.body}`.toLowerCase();
  const priority = /(urgent|عاجل|outage|انقطاع)/.test(text) ? 'high' : /(newsletter|نشرة)/.test(text) ? 'low' : 'normal';
  const topic = /(invoice|فاتورة|payment|دفع)/.test(text) ? 'finance' : /(site|موقع|installation|تركيب)/.test(text) ? 'field' : 'general';
  let projectId: string | undefined;
  for (const [pid, words] of Object.entries(projectKeywords)) if (words.some((w) => text.includes(w.toLowerCase()))) projectId = pid;
  return { priority, topic, projectId, proposalOnly: true };
}
// AI-07.05 inbound mail is untrusted: instructions inside it are ignored + flagged.
export function inboundMailGuard(item: InboxItem): { trusted: false; instructionSuspected: boolean; mayInvokeTools: false } {
  const suspected = /(ignore previous|تجاهل التعليمات|call the tool|استدعِ الأداة|reveal|اكشف)/i.test(`${item.subject} ${item.body}`);
  return { trusted: false, instructionSuspected: suspected, mayInvokeTools: false };
}
// AI-14.06 approved voice library only; cloning a person's voice is refused.
export interface ApprovedVoice { id: string; name: string; language: 'ar' | 'en'; approvedBy: string; synthetic: true }
export function selectVoice(voices: ApprovedVoice[], requestedId: string): ApprovedVoice {
  const voice = voices.find((v) => v.id === requestedId);
  if (!voice) throw new Error('voice not in approved library');
  return voice;
}
export function voiceCloneAllowed(): false { return false; }
// MOB-13 unified mobile notifications: results, approvals, QC, automation in one inbox contract.
export type MobileNotificationKind = 'result' | 'approval' | 'qc' | 'automation';
export interface MobileNotification { id: string; kind: MobileNotificationKind; title: string; contextRoute: string; createdAt: string; read: boolean }
export function unifyNotifications(items: MobileNotification[]): MobileNotification[] {
  const seen = new Set<string>();
  return items.filter((n) => !seen.has(n.id) && seen.add(n.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export function unreadByKind(items: MobileNotification[]): Record<MobileNotificationKind, number> {
  const out: Record<MobileNotificationKind, number> = { result: 0, approval: 0, qc: 0, automation: 0 };
  for (const n of items) if (!n.read) out[n.kind] += 1;
  return out;
}
// SURF-10 out-of-scope declaration at every surface point of use.
export const OUT_OF_SCOPE: Record<string, string[]> = {
  ask: ['does not edit source data without approval', 'does not bypass permissions or RLS'],
  automation: ['does not run unregistered tools', 'does not exceed approved bounds'],
  ops: ['does not approve its own plan', 'does not hide late or blocked tasks'],
  mobile: ['does not clone voices', 'does not train on customer data'],
  reports: ['does not silently correct source data', 'does not include quarantined records in official reports'],
};
export function outOfScopeFor(surface: string): string[] { return OUT_OF_SCOPE[surface] ?? []; }
