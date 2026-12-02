import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Approvals } from './Approvals';

/** DB item 8 (part 3): the dashboard card link carries its region as `?region_id=`; the inbox keeps the waiting tasks of that region and the chip removes the filter. */
describe('Approvals region chip', () => {
  const show = (route: string) => renderApp(<Routes><Route path="/approvals" element={<Approvals />} /></Routes>, { route });

  it('filters the inbox to the region of the link and the chip removes the filter', async () => {
    await signIn('pm');
    show('/approvals?region_id=6');
    expect(await screen.findByTestId('approvals-region-chip')).toHaveTextContent('Region:');
    await screen.findByTestId('approvals-list');
    await waitFor(() => {
      const rows = screen.getByTestId('approvals-list').querySelectorAll('[data-site]');
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) expect(['GM117', 'GM131']).toContain(r.getAttribute('data-site'));
    });
    await userEvent.click(screen.getByTestId('approvals-region-clear'));
    expect(screen.queryByTestId('approvals-region-chip')).toBeNull();
    await waitFor(() => {
      const sites = [...screen.getByTestId('approvals-list').querySelectorAll('[data-site]')].map((r) => r.getAttribute('data-site'));
      expect(sites).toContain('WM105');
    });
  }, 20_000);

  it('no region in the link, no chip', async () => {
    await signIn('pm');
    show('/approvals');
    await screen.findByTestId('approvals-list');
    expect(screen.queryByTestId('approvals-region-chip')).toBeNull();
  }, 20_000);
});
