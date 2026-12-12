import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1421 (migration 1421): G-2 follow-ups of the Acceptance Tests register, each one off by default (Settings > Registers > Acceptance tests). */
export interface UiAcceptance {
  fail_opens_snag: boolean; snag_type_id: string; snag_severity: string; snag_scope: 'CW' | 'TE';
  gate_requires_pass: boolean; gate_codes: string[];
  pass_rate_in_report: boolean; pass_rate_amber: number; pass_rate_red: number;
}

/** The look before anything is saved (the seed of migration 1421). */
export const ACCEPTANCE_SEED: UiAcceptance = {
  fail_opens_snag: false, snag_type_id: '', snag_severity: '', snag_scope: 'TE',
  gate_requires_pass: false, gate_codes: [], pass_rate_in_report: false, pass_rate_amber: 90, pass_rate_red: 75,
};

/** The setting, complete (the seed fills what the server did not send). */
export function useAcceptanceSettings(): UiAcceptance {
  const d = (useUiFeatures() as unknown as { acceptance?: Partial<UiAcceptance> }).acceptance;
  return { ...ACCEPTANCE_SEED, ...d };
}

/** Gate codes typed as a list: split on commas, spaces and line breaks, drop empties and repeats. */
export function parseGateCodes(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((c) => c.trim()).filter(Boolean))];
}
