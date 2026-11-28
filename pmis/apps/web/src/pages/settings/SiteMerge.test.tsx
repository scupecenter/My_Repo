import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SiteMerge } from './SiteMerge';

const fill = async (keep: string, dup: string) => {
  await userEvent.type(await screen.findByTestId('sm-keep'), keep);
  await userEvent.type(screen.getByTestId('sm-dup'), dup);
  await userEvent.click(screen.getByTestId('sm-find'));
};

describe('merge duplicate sites (0821)', () => {
  it('previews what moves and what stays, then merges with a reason', async () => {
    await signIn('pm');
    renderApp(<SiteMerge />);
    await fill('TR-101', 'TR-102');
    const pv = await screen.findByTestId('sm-preview');
    expect(within(pv).getByText(/register_records: 12/)).toBeInTheDocument();
    expect(within(pv).getByText(/task_instances: 40/)).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('sm-merge'));
    const dlg = await screen.findByTestId('sm-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'Created twice by the import');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    expect(await screen.findByTestId('sm-done')).toHaveTextContent(/TR-102/);
  });

  it('refuses sites of two regions and reports an unknown Site ID', async () => {
    await signIn('pm');
    renderApp(<SiteMerge />);
    await fill('TR-101', 'BN-205');
    expect(await screen.findByTestId('sm-conflict')).toBeInTheDocument();
    expect(screen.getByTestId('sm-merge')).toBeDisabled();
    await userEvent.clear(screen.getByTestId('sm-dup'));
    await userEvent.type(screen.getByTestId('sm-dup'), 'ZZ-999');
    await userEvent.click(screen.getByTestId('sm-find'));
    await waitFor(() => expect(screen.getByTestId('sm-missing')).toHaveTextContent(/ZZ-999/));
  });
});
