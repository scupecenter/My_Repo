import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** O&M/ALM PR2 (999721): the custody screen is wired to the om custody doors. */
const page = readFileSync(resolve(__dirname, 'OmCustody.tsx'), 'utf8');
const api = readFileSync(resolve(__dirname, '../api/omCustody.ts'), 'utf8');
const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');

describe('om custody web (999721)', () => {
  it('routes /om/custody and calls every door', () => {
    expect(app).toContain('path="om/custody"');
    for (const p of ['/om/custody', '/hierarchy', '/custody?discipline=',
      '/custody/transfers', '/custody/history', '/settings/om']) {
      expect(api).toContain(p);
    }
  });
  it('shows both custody axes, hierarchy classes and the legacy flag', () => {
    for (const v of ['contract_owner_party_id', 'operational_custody_party_id',
      'LEGACY_UNVERIFIED', 'sub_site', 'effective_customer_id', 'root_site_id']) {
      expect(page + api).toContain(v);
    }
  });
});
