import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Approvals } from './Approvals';
import { Warehouse } from './Warehouse';

/** E15 rollout: the Warehouse tabs and Approvals print the live view from the More menu, like registers. */
describe('Print / Save as PDF on Warehouse and Approvals', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('Warehouse prints the open tab', async () => {
    await signIn('pm');
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderApp(<Warehouse />, { route: '/warehouse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-movements'));
    await u.click(await screen.findByTestId('more-menu'));
    await u.click(await screen.findByTestId('print-view'));
    expect(print).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-print-title]')?.textContent).toContain('movements');
  });

  it('Approvals prints the list', async () => {
    await signIn('pm');
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderApp(<Approvals />, { route: '/approvals' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('more-menu'));
    await u.click(await screen.findByTestId('print-view'));
    expect(print).toHaveBeenCalledOnce();
  });
});
