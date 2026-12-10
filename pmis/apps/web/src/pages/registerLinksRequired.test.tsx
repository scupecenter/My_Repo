import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRegisterLinks } from '@/mocks/handlers.registerLinks';
import { renderApp, signIn } from '@/test/utils';
import { RegisterLinksPanel } from './settings/RegisterLinksPanel';

/** R-b: each link has its own "required before submit" switch, off by default; changing it needs a reason like the other switches. */
beforeEach(() => resetRegisterLinks());

describe('register links: required before submit', () => {
  it('starts off, switches on with a reason and stays on after the save', async () => {
    await signIn('pm');
    renderApp(<RegisterLinksPanel />, { route: '/' });
    const u = userEvent.setup();
    const sw = await screen.findByTestId('link-required_before_submit-warehouse-procurement_order_id');
    expect(sw).not.toBeChecked();
    await u.click(sw);
    await u.type(await screen.findByTestId('link-flag-dialog-reason'), 'Warehouse rows need their order');
    await u.click(screen.getByTestId('link-flag-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('link-required_before_submit-warehouse-procurement_order_id')).toBeChecked());
    expect(screen.getByTestId('link-required_before_submit-issues-risk_entity_id')).not.toBeChecked();   // only that link
  });
});
