/**
 * AI-14.06 — approved system voices only; no voice cloning.
 *
 * Reading aloud uses a catalogue of approved system voices the user picks
 * from. Cloning a real person's voice, or using a user's recordings for
 * training/generation, is forbidden unless that person gave explicit,
 * separate, documented consent that can be withdrawn. Generated speech is
 * labelled as generated when settings require it.
 */

export interface ApprovedVoice {
  voiceId: string;
  gender: 'male' | 'female';
  ageBand: 'young_adult' | 'adult' | 'mature';
  dialect: string;
  formality: 'formal' | 'neutral' | 'friendly';
  languages: Array<'ar' | 'en'>;
  /** System catalogue voices are never derived from a real person. */
  source: 'system_catalogue';
}

export const APPROVED_VOICES: ApprovedVoice[] = [
  { voiceId: 'sys-ar-male-formal', gender: 'male', ageBand: 'adult', dialect: 'ar-MSA', formality: 'formal', languages: ['ar', 'en'], source: 'system_catalogue' },
  { voiceId: 'sys-ar-male-neutral', gender: 'male', ageBand: 'adult', dialect: 'ar-MSA', formality: 'neutral', languages: ['ar'], source: 'system_catalogue' },
  { voiceId: 'sys-ar-female-formal', gender: 'female', ageBand: 'adult', dialect: 'ar-MSA', formality: 'formal', languages: ['ar', 'en'], source: 'system_catalogue' },
  { voiceId: 'sys-en-male-neutral', gender: 'male', ageBand: 'adult', dialect: 'en', formality: 'neutral', languages: ['en'], source: 'system_catalogue' },
  { voiceId: 'sys-en-female-neutral', gender: 'female', ageBand: 'adult', dialect: 'en', formality: 'neutral', languages: ['en'], source: 'system_catalogue' },
];

export interface VoiceCloneConsent {
  personId: string;
  /** Consent for cloning/training must be separate from general terms. */
  separateExplicitConsent: boolean;
  documented: boolean;
  withdrawn: boolean;
  purposes: Array<'clone' | 'train' | 'generate'>;
}

export type VoiceUseRequest =
  | { kind: 'catalogue'; voiceId: string }
  | { kind: 'clone_of_person'; personId: string; consent: VoiceCloneConsent | null }
  | { kind: 'train_on_recordings'; personId: string; consent: VoiceCloneConsent | null };

export interface VoiceUseVerdict {
  allowed: boolean;
  reason?: 'unknown_voice' | 'cloning_requires_separate_consent' | 'training_requires_separate_consent';
  voice?: ApprovedVoice;
}

function consentCovers(consent: VoiceCloneConsent | null, personId: string, purpose: 'clone' | 'train'): boolean {
  return Boolean(
    consent &&
      consent.personId === personId &&
      consent.separateExplicitConsent &&
      consent.documented &&
      !consent.withdrawn &&
      consent.purposes.includes(purpose),
  );
}

/** AI-14.06 gate for every text-to-speech / training use of a voice. */
export function voiceUseGate(request: VoiceUseRequest): VoiceUseVerdict {
  if (request.kind === 'catalogue') {
    const voice = APPROVED_VOICES.find((v) => v.voiceId === request.voiceId);
    return voice ? { allowed: true, voice } : { allowed: false, reason: 'unknown_voice' };
  }
  if (request.kind === 'clone_of_person') {
    return consentCovers(request.consent, request.personId, 'clone')
      ? { allowed: true }
      : { allowed: false, reason: 'cloning_requires_separate_consent' };
  }
  return consentCovers(request.consent, request.personId, 'train')
    ? { allowed: true }
    : { allowed: false, reason: 'training_requires_separate_consent' };
}

export interface GeneratedSpeechLabel {
  /** Visible/audible label that the reading is machine-generated. */
  labelAr: string;
  labelEn: string;
  required: boolean;
}

export function generatedSpeechLabel(settings: { labelGeneratedSpeech: boolean }): GeneratedSpeechLabel {
  return {
    labelAr: 'قراءة مولّدة آليًا',
    labelEn: 'Machine-generated reading',
    required: settings.labelGeneratedSpeech,
  };
}

/** Speed is clamped to the approved 0.75x–1.5x settings range (AI-14). */
export function clampSpeechRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return Math.min(1.5, Math.max(0.75, rate));
}
