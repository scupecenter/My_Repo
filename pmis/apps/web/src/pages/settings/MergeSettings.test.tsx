import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Imports } from './Imports';

describe('who may merge duplicate sites (mock API)', () => {
  it('is on by default, is changed with a reason, and shows the merge log', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Imports />);
    const box = await screen.findByTestId('merge-templates-owner');
    expect(box).toBeChecked();
    expect(await screen.findByTestId('merge-log')).toHaveTextContent('TRP-001-DUP');
    await u.click(box);
    await u.click(screen.getByTestId('merge-save'));
    expect(await screen.findByTestId('merge-dialog')).toBeInTheDocument();
    await u.type(screen.getByRole('textbox'), 'only the admin for now');
    await u.click(screen.getByRole('button', { name: /confirm|save|apply/i }));
    await waitFor(() => expect(screen.getByTestId('merge-templates-owner')).not.toBeChecked());
  });
});
  it('is off by default, is changed with a reason, and shows the merge log', async () => {
    expect(box).not.toBeChecked();
    await u.type(screen.getByRole('textbox'), 'let templates owners merge');
    await waitFor(() => expect(screen.getByTestId('merge-templates-owner')).toBeChecked());
