import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { RIGHTS } from './Delegation';

/** SC-1/SC-2 (contract 0.15.4071): the right to change a Site ID is granted and taken back in Settings, Delegations; it is labelled in EN and AR. */
describe('the edit-Site-ID right is Settings-controlled', () => {
  it('is on the delegation list', () => { expect(RIGHTS).toContain('sites.edit_site_code'); });
  it('has an EN and an AR label', () => {
    const label = (d: unknown) => JSON.stringify(d).includes('"sites.edit_site_code":"');
    expect(label(en)).toBe(true);
    expect(label(ar)).toBe(true);
  });
});
