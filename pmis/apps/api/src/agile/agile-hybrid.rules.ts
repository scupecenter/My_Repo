// Hybrid delivery (migration 9926): pure delivery-mode rules.
export const DELIVERY_MODES = ['waterfall', 'agile', 'hybrid'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export function deliveryModeErrors(input: {
  mode: string; cadence?: string | null; gate_codes?: string[];
}): string[] {
  const errs: string[] = [];
  if (!(DELIVERY_MODES as readonly string[]).includes(input.mode)) errs.push('mode_invalid');
  if (input.mode === 'hybrid' && (!input.gate_codes?.length || !input.cadence)) errs.push('hybrid_needs_gates_and_cadence');
  if (input.mode === 'agile' && !input.cadence) errs.push('agile_needs_cadence');
  return errs;
}
