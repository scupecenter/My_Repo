import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { ConditionsEditor, REGULATORY_PERMITS } from './Conditions';

/** GR-9 (migration 1140): the permit-condition picker always offers the three regulatory permit types. */
describe('GR-9 permit condition picker', () => {
  it('the datalist of a permit condition offers the three regulatory permit types, besides the permits already in use', () => {
    render(<ConditionsEditor value={[{ type: 'permit', ref: '' }]} onChange={() => undefined} prefix="t" tasks={[]} milestones={[]} permits={['Existing Permit']} />);
    const options = Array.from(document.getElementById('t-permits')?.querySelectorAll('option') ?? []).map((o) => o.getAttribute('value'));
    expect(options).toContain('Frequency License');
    expect(options).toContain('Aviation Height Clearance');
    expect(options).toContain('Environmental Permit');
    expect(options).toContain('Existing Permit');
  });
  it('a stop-work condition offers the same three (it shares the permit picker)', () => {
    render(<ConditionsEditor value={[{ type: 'stop_work_blocks', ref: '' }]} onChange={() => undefined} prefix="s" tasks={[]} milestones={[]} permits={[]} />);
    const options = Array.from(document.getElementById('s-permits')?.querySelectorAll('option') ?? []).map((o) => o.getAttribute('value'));
    expect(options).toEqual(expect.arrayContaining([...REGULATORY_PERMITS]));
  });
});
