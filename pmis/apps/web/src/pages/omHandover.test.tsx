import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** O&M/ALM PR3 (999722): the handover screen is wired to the om/handover doors. */
const page = readFileSync(resolve(__dirname, 'OmHandover.tsx'), 'utf8');
const api = readFileSync(resolve(__dirname, '../api/omHandover.ts'), 'utf8');
const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');

describe('om handover web (999722)', () => {
  it('routes /om/handover and calls every door', () => {
    expect(app).toContain('path="om/handover"');
    for (const p of ['/om/handover', '/om/handover/batches', '/decide', '/dossier',
      '/readiness', '/finalize', '/settings/om-handover']) {
      expect(api).toContain(p);
    }
  });
  it('wires create, add-item, freeze-dossier and settings activation in the page', () => {
    for (const hook of ['useCreateHandoverBatch', 'useAddHandoverItems', 'freezeHandoverDossier',
      'useOmHandoverSettings', 'useSaveOmHandoverSettings']) {
      expect(page).toContain(hook);
    }
    for (const id of ['om-handover-create', 'om-handover-add-item', 'om-handover-freeze-dossier',
      'om-handover-enable']) {
      expect(page).toContain(id);
    }
  });
  it('shows independent decisions, custody and the legacy flag', () => {
    for (const v of ['ACCEPT_WITH_SNAGS', 'REJECT', 'LEGACY_UNVERIFIED', 'custody_transfers']) {
      expect(page).toContain(v);
    }
  });
});
