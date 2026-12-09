import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { RelationSchedulingScreen } from './RelationScheduling';

describe('relation scheduling (4209)', () => {
  it('starts off with no pair, adds a pair, switches it on with a reason and saves a new version', async () => {
    await signIn('pm');
    renderApp(<RelationSchedulingScreen />);
    expect(await screen.findByTestId('relsched-enabled')).not.toBeChecked();
    expect(screen.queryByTestId('relsched-pair-0')).not.toBeInTheDocument();
    expect(screen.getByTestId('relsched-save')).toBeDisabled();
    await userEvent.click(screen.getByTestId('relsched-add'));
    await userEvent.click(screen.getByTestId('relsched-enabled'));
    await userEvent.click(screen.getByTestId('relsched-pair-enabled-0'));
    await userEvent.click(screen.getByTestId('relsched-save'));
    const dlg = await screen.findByTestId('relsched-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'Move dates when a blocker is late');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(screen.queryByTestId('relsched-dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('relation-scheduling-version').textContent).toMatch(/1/));
    const saved = await api.get<{ enabled: boolean; pairs: { enabled: boolean }[] }>('/settings/relation-scheduling');
    expect(saved.enabled).toBe(true);
    expect(saved.pairs[0]?.enabled).toBe(true);
  });
});
