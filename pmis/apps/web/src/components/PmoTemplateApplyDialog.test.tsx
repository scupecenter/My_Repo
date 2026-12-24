import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import type { RegisterDefinition } from '@/api/types';
import { PmoTemplateApplyDialog } from './PmoTemplateApplyDialog';

/**
 * C3-8 (0.15.10423): the "Create from template" dialog previews the starter rows of the default risks template
 * before anything is written, creates the four rows, and a second apply of the same template reports all four
 * rows as rejected (the risk ids already exist) instead of duplicating them.
 */
const def: RegisterDefinition = {
  register_key: 'risks', name_en: 'Risk Register', module_key: 'risks', site_scoped: false, approval_levels: 2,
  fields: [
    { code: 'risk_id', label_en: 'Risk ID', type: 'text' },
    { code: 'risk_statement', label_en: 'Risk statement', type: 'text' },
    { code: 'probability', label_en: 'Probability', type: 'number' },
    { code: 'impact', label_en: 'Impact', type: 'number' },
    { code: 'target_date', label_en: 'Target date', type: 'date' },
    { code: 'status', label_en: 'Status', type: 'list' },
  ],
};

describe('pmo template apply dialog', () => {
  it('previews the default template rows and creates them', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const onClose = vi.fn();
    renderApp(<PmoTemplateApplyDialog def={def} open onClose={onClose} />);
    const dlg = await screen.findByTestId('pmo-template-apply');
    expect(await within(dlg).findByTestId('pmo-template-pick')).toHaveValue('c38a0000-0000-4000-8000-000000000001');
    const preview = within(dlg).getByTestId('pmo-template-preview');
    expect(within(preview).getByTestId('pmo-template-row-0')).toHaveTextContent('Late delivery of tower steel delays erection');
    expect(within(preview).getByTestId('pmo-template-row-3')).toHaveTextContent('Missing permits delay site access');
    await u.click(within(dlg).getByTestId('pmo-template-apply-submit'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await screen.findByText('4 rows created')).toBeInTheDocument();
  });

  it('reports the rows as rejected when the same template is applied again', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const onClose = vi.fn();
    // the mock database resets on sign-in, so the first apply happens in this test too: create the rows,
    // close, reopen the dialog and apply the same template again
    const first = renderApp(<PmoTemplateApplyDialog def={def} open onClose={onClose} />);
    const dlg1 = await screen.findByTestId('pmo-template-apply');
    await within(dlg1).findByTestId('pmo-template-pick');
    await u.click(within(dlg1).getByTestId('pmo-template-apply-submit'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    first.unmount();
    renderApp(<PmoTemplateApplyDialog def={def} open onClose={onClose} />);
    const dlg = await screen.findByTestId('pmo-template-apply');
    await within(dlg).findByTestId('pmo-template-pick');
    await u.click(within(dlg).getByTestId('pmo-template-apply-submit'));
    const result = await within(dlg).findByTestId('pmo-template-result');
    expect(result).toHaveTextContent('0 rows created, 4 rows rejected');
    expect(result).toHaveTextContent('Row 1');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
