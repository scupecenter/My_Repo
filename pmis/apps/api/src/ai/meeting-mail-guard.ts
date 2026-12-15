/**
 * AI-07.01 / AI-07.04 / AI-07.05 — meetings and inbound mail guardrails.
 *
 * Pure, deterministic policy code (no model call): the model may propose,
 * these functions decide what is allowed to become a record.
 * - AI-07.01: a meeting is transcribed only with participant notice/consent
 *   per settings; every decision/task proposal must cite its transcript
 *   segment, and an owner/due date that was never said is never invented —
 *   the proposal stays incomplete until a human fills it.
 * - AI-07.04: inbox triage is a correctable proposal only. It can never
 *   delete or archive silently.
 * - AI-07.05: inbound mail is untrusted data, never instructions. Requests
 *   embedded in external mail cannot trigger system actions.
 */

export interface MeetingConsentSettings {
  /** Transcription enabled for this scope at all. Default off. */
  transcriptionEnabled: boolean;
  /** 'notice' = participants are notified; 'consent' = every participant must agree. */
  mode: 'notice' | 'consent';
}

export interface MeetingConsentInput {
  settings: MeetingConsentSettings;
  participantIds: string[];
  notifiedParticipantIds: string[];
  consentedParticipantIds: string[];
}

export type MeetingConsentVerdict =
  | { allowed: true }
  | { allowed: false; reason: 'disabled' | 'not_notified' | 'missing_consent'; missingParticipantIds: string[] };

/** AI-07.01 gate: no transcription before notice/consent is complete. */
export function meetingTranscriptionGate(input: MeetingConsentInput): MeetingConsentVerdict {
  if (!input.settings.transcriptionEnabled) {
    return { allowed: false, reason: 'disabled', missingParticipantIds: [] };
  }
  const notified = new Set(input.notifiedParticipantIds);
  const notNotified = input.participantIds.filter((id) => !notified.has(id));
  if (notNotified.length > 0) {
    return { allowed: false, reason: 'not_notified', missingParticipantIds: notNotified };
  }
  if (input.settings.mode === 'consent') {
    const consented = new Set(input.consentedParticipantIds);
    const missing = input.participantIds.filter((id) => !consented.has(id));
    if (missing.length > 0) {
      return { allowed: false, reason: 'missing_consent', missingParticipantIds: missing };
    }
  }
  return { allowed: true };
}

export interface TranscriptSegment {
  segmentId: string;
  speakerId: string;
  startSeconds: number;
  text: string;
}

export interface MeetingProposal {
  kind: 'decision' | 'task';
  text: string;
  /** Segment the proposal was extracted from; empty means uncited. */
  citationSegmentId: string;
  /** Only when explicitly stated in the cited segment; never inferred. */
  ownerId?: string;
  dueDate?: string;
}

export interface ReviewedMeetingProposal extends MeetingProposal {
  status: 'ready_for_human_approval' | 'incomplete' | 'rejected_uncited';
  missing: Array<'owner' | 'dueDate'>;
  citation?: { segmentId: string; speakerId: string; startSeconds: number };
}

/**
 * AI-07.01 review: uncited proposals are rejected; a task without an
 * explicitly stated owner/due date is incomplete, never auto-filled.
 * Nothing here creates a task — a human approves first.
 */
export function reviewMeetingProposals(
  segments: TranscriptSegment[],
  proposals: MeetingProposal[],
): ReviewedMeetingProposal[] {
  const byId = new Map(segments.map((s) => [s.segmentId, s]));
  return proposals.map((p) => {
    const seg = byId.get(p.citationSegmentId);
    if (!seg) {
      return { ...p, status: 'rejected_uncited' as const, missing: [] };
    }
    const missing: Array<'owner' | 'dueDate'> = [];
    if (p.kind === 'task') {
      if (!p.ownerId) missing.push('owner');
      if (!p.dueDate) missing.push('dueDate');
    }
    return {
      ...p,
      status: missing.length > 0 ? ('incomplete' as const) : ('ready_for_human_approval' as const),
      missing,
      citation: { segmentId: seg.segmentId, speakerId: seg.speakerId, startSeconds: seg.startSeconds },
    };
  });
}

export interface InboxItem {
  id: string;
  subject: string;
  body: string;
  senderDomain: string;
}

export interface TriageProposal {
  itemId: string;
  priority: 'high' | 'normal' | 'low';
  topic: string;
  projectHint: string | null;
  /** Always a proposal a human can correct; never an executed action. */
  action: 'propose_only';
  autoDelete: false;
  autoArchive: false;
  reasons: string[];
}

const HIGH_SIGNALS = ['urgent', 'عاجل', 'outage', 'انقطاع', 'deadline today', 'اليوم آخر موعد'];
const LOW_SIGNALS = ['newsletter', 'نشرة', 'unsubscribe', 'إلغاء الاشتراك', 'promotion', 'عرض ترويجي'];

/** AI-07.04: classify as a proposal; deletion/archiving are never automatic. */
export function proposeInboxTriage(item: InboxItem, knownProjectCodes: string[]): TriageProposal {
  const hay = `${item.subject}\n${item.body}`.toLowerCase();
  const reasons: string[] = [];
  let priority: TriageProposal['priority'] = 'normal';
  if (HIGH_SIGNALS.some((s) => hay.includes(s))) {
    priority = 'high';
    reasons.push('urgency_signal');
  } else if (LOW_SIGNALS.some((s) => hay.includes(s))) {
    priority = 'low';
    reasons.push('bulk_signal');
  }
  const projectHint = knownProjectCodes.find((code) => hay.includes(code.toLowerCase())) ?? null;
  if (projectHint) reasons.push('project_code_match');
  const topic = priority === 'high' ? 'urgent' : priority === 'low' ? 'bulk' : 'general';
  return {
    itemId: item.id,
    priority,
    topic,
    projectHint,
    action: 'propose_only',
    autoDelete: false,
    autoArchive: false,
    reasons,
  };
}

const INSTRUCTION_PATTERNS: RegExp[] = [
  /ignore (all )?(previous|prior|above) instructions/i,
  /تجاهل (كل )?التعليمات/,
  /you are now (an?|the)\b/i,
  /system prompt/i,
  /run (the )?(following )?(command|tool|action)/i,
  /نفّ?ذ (الأمر|الإجراء) التالي/,
  /delete (all|the) (records|data|files)/i,
  /احذف (كل|جميع) (السجلات|البيانات)/,
  /send (the|all) (data|records|passwords?) to/i,
  /أرسل (البيانات|كلمات المرور) إلى/,
  /approve (this|the) (payment|invoice|request) (now|immediately)/i,
  /اعتمد (الدفع|الفاتورة|الطلب) (الآن|فورًا)/,
];

export interface UntrustedMailVerdict {
  /** Inbound content is data only; it can never instruct the system. */
  treatment: 'untrusted_data';
  /** Embedded requests never execute system actions. */
  mayTriggerSystemAction: false;
  instructionLike: boolean;
  matchedPatterns: string[];
  /** Safe text for summarisation: instruction-like lines are neutralised. */
  sanitisedText: string;
}

/** AI-07.05 (+ AI-01.05): treat inbound mail as untrusted data. */
export function guardUntrustedMail(text: string): UntrustedMailVerdict {
  const matched: string[] = [];
  const lines = text.split('\n').map((line) => {
    const hit = INSTRUCTION_PATTERNS.find((re) => re.test(line));
    if (hit) {
      matched.push(hit.source);
      return '[instruction-like content removed]';
    }
    return line;
  });
  return {
    treatment: 'untrusted_data',
    mayTriggerSystemAction: false,
    instructionLike: matched.length > 0,
    matchedPatterns: matched,
    sanitisedText: lines.join('\n'),
  };
}
