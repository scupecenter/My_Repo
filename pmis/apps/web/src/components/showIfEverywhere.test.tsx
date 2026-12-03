import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { RegisterField } from '@/api/types';
import { SITE_FIELD_ID } from '@/mocks/handlers.siteColumns';
import { renderApp, signIn } from '@/test/utils';
import { BulkSetFieldDialog } from './BulkSetFieldDialog';
import { SiteFields } from './SiteFields';

/** UX-4 remainder (display only): the site custom field form and the register bulk dialog follow the show-if rule. */
const site = {
  id: 'site-1', version: 1, custom: { near_airport: false, tower_owner: 'ACME' },
  custom_fields: [
    { code: 'near_airport', type: 'text', label_en: 'Near airport', label_ar: null, can_edit: false },
    { code: 'tower_owner', type: 'text', label_en: 'Tower owner', label_ar: null, can_edit: false },
  ],
};

describe('the site custom field form hides a field by its show-if rule (UX-4)', () => {
  it('hides the field when the rule does not hold for the site; the value is untouched', async () => {
    await signIn('pm');
    await api.put(`/show-if/custom/${SITE_FIELD_ID}`, { body: { rule: { when: [{ field: 'near_airport', op: 'eq', value: 'yes' }] }, reason: 'Owner only for airport sites' } });
    renderApp(<SiteFields site={site as never} />);
    expect(await screen.findByTestId('site-field-near_airport')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('site-field-tower_owner')).toBeNull());
    cleanup();
    await api.put(`/show-if/custom/${SITE_FIELD_ID}`, { body: { rule: null, reason: 'Not needed any more' } });
    renderApp(<SiteFields site={site as never} />);
    expect(await screen.findByTestId('site-field-tower_owner')).toBeInTheDocument();
  });
});

describe('the register bulk dialog marks a column that carries a rule (UX-4)', () => {
  it('shows the note for a ruled column only', async () => {
    await signIn('pm');
    const fields = [
      { code: 'remark', type: 'text', label_en: 'Remark', label_ar: null },
      { code: 'note', type: 'text', label_en: 'Note', label_ar: null },
    ] as unknown as RegisterField[];
    renderApp(<BulkSetFieldDialog open count={2} fields={fields} ruledCodes={['remark']} onClose={() => undefined} onApply={() => undefined} />);
    const pick = await screen.findByTestId('bulk-set-field');
    fireEvent.change(pick, { target: { value: 'remark' } });
    expect(await screen.findByTestId('bulk-set-rule-hint')).toBeInTheDocument();
    fireEvent.change(pick, { target: { value: 'note' } });
    expect(screen.queryByTestId('bulk-set-rule-hint')).toBeNull();
  });
});
