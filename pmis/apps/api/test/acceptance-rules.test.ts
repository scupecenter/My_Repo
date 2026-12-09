import { describe, expect, it } from 'vitest';
import { ACCEPTANCE_SEED, acceptanceSettings, contractFill, passRateLevel, shouldOpenSnag, snagText } from '../src/acceptance/acceptance-rules';

describe('Acceptance tests follow-ups (G-2): rules', () => {
  it('everything is off by default and a bad value stays the seed', () => {
    expect(acceptanceSettings(undefined)).toEqual(ACCEPTANCE_SEED);
    expect(acceptanceSettings('x')).toEqual(ACCEPTANCE_SEED);
    expect(acceptanceSettings({ fail_opens_snag: 'yes', gate_codes: 'G1' })).toEqual(ACCEPTANCE_SEED);
    expect(ACCEPTANCE_SEED.fail_opens_snag || ACCEPTANCE_SEED.gate_requires_pass || ACCEPTANCE_SEED.pass_rate_in_report).toBe(false);
  });

  it('keeps the saved values and trims the gate codes', () => {
    const s = acceptanceSettings({ fail_opens_snag: true, snag_type_id: ' t1 ', snag_severity: 'MAJOR', snag_scope: 'CW', gate_requires_pass: true, gate_codes: ['G3 ', '', 4], pass_rate_amber: 80, pass_rate_red: 60 });
    expect(s).toMatchObject({ fail_opens_snag: true, snag_type_id: 't1', snag_severity: 'MAJOR', snag_scope: 'CW', gate_codes: ['G3'], pass_rate_amber: 80, pass_rate_red: 60 });
  });

  it('opens a snag only for a Fail, with the switch on, a type and severity set, and no snag linked yet', () => {
    const on = acceptanceSettings({ fail_opens_snag: true, snag_type_id: 't1', snag_severity: 'MAJOR' });
    expect(shouldOpenSnag(on, { result: 'Fail' })).toBe(true);
    expect(shouldOpenSnag(on, { result: 'Pass' })).toBe(false);
    expect(shouldOpenSnag(on, { result: 'Retest' })).toBe(false);
    expect(shouldOpenSnag(on, { result: 'Fail', snag_record_id: 'abc' })).toBe(false);
    expect(shouldOpenSnag(acceptanceSettings({ fail_opens_snag: true, snag_severity: 'MAJOR' }), { result: 'Fail' })).toBe(false);
    expect(shouldOpenSnag(ACCEPTANCE_SEED, { result: 'Fail' })).toBe(false);
  });

  it('writes the snag text from the test', () => {
    const t = snagText({ test_no: 'AT-7', test_type: 'VSWR', sector: 'S1', measured_value: 1.9, limit_max: 1.5, evidence_ref: 'IMG_1' });
    expect(t.title).toBe('Acceptance test failed: AT-7 (VSWR)');
    expect(t.description).toContain('Measured: 1.9 (limits - to 1.5)');
    expect(snagText({}).title).toBe('Acceptance test failed: ?');
  });

  it('first-time pass rate: insufficient under the sample, amber and red below the limits', () => {
    expect(passRateLevel(0, 0, 90, 75, 3)).toEqual({ pct: null, level: 'insufficient' });
    expect(passRateLevel(1, 2, 90, 75, 3)).toEqual({ pct: 50, level: 'insufficient' });
    expect(passRateLevel(9, 10, 90, 75, 3)).toEqual({ pct: 90, level: 'ok' });
    expect(passRateLevel(8, 10, 90, 75, 3)).toEqual({ pct: 80, level: 'amber' });
    expect(passRateLevel(7, 10, 90, 75, 3)).toEqual({ pct: 70, level: 'red' });
  });
});

describe('contractFill (item 24)', () => {
  const line = { contractor_record_id: 'c-1' };
  it('fills an empty contractor from the linked contract line', () => {
    expect(contractFill({ contract_boq_record_id: 'b-1' }, line)).toEqual({ contractor_record_id: 'c-1' });
  });
  it('never replaces a typed contractor, and does nothing without a link or a line', () => {
    expect(contractFill({ contract_boq_record_id: 'b-1', contractor_record_id: 'c-9' }, line)).toEqual({});
    expect(contractFill({}, line)).toEqual({});
    expect(contractFill({ contract_boq_record_id: 'b-1' }, null)).toEqual({});
    expect(contractFill({ contract_boq_record_id: 'b-1' }, { contractor_record_id: '' })).toEqual({});
  });
});
import { ACCEPTANCE_SEED, acceptanceSettings, passRateLevel, shouldOpenSnag, snagText } from '../src/acceptance/acceptance-rules';





