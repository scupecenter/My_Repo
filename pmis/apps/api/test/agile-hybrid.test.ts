import { describe, expect, it } from 'vitest';
import { deliveryModeErrors } from '../src/agile/agile-hybrid.rules';

describe('hybrid delivery (9926)', () => {
  it('requires gates and cadence for hybrid, cadence for agile', () => {
    expect(deliveryModeErrors({ mode: 'hybrid', cadence: 'biweekly', gate_codes: ['G1'] })).toEqual([]);
    expect(deliveryModeErrors({ mode: 'hybrid' })).toContain('hybrid_needs_gates_and_cadence');
    expect(deliveryModeErrors({ mode: 'agile' })).toContain('agile_needs_cadence');
    expect(deliveryModeErrors({ mode: 'waterfall' })).toEqual([]);
    expect(deliveryModeErrors({ mode: 'scrum' })).toContain('mode_invalid');
  });
});
