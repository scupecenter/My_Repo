import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ContractorMerge } from './ContractorMerge';

describe('merge duplicate contractors (mock API)', () => {
  it('shows the preview, refuses the same contractor twice, merges with a reason and shows the log', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<ContractorMerge />);
    expect(await screen.findByTestId('cm-log')).toHaveTextContent('Acme Telecom Ltd');
    await u.type(screen.getByTestId('cm-keep'), 'Acme Telecom');
    await u.type(screen.getByTestId('cm-dup'), 'acme telecom');
    await u.click(screen.getByTestId('cm-find'));
    expect(await screen.findByTestId('cm-conflict')).toBeInTheDocument();
    expect(screen.getByTestId('cm-merge')).toBeDisabled();
    await u.clear(screen.getByTestId('cm-dup'));
    await u.type(screen.getByTestId('cm-dup'), 'Acme Telecom Ltd');
    await u.click(screen.getByTestId('cm-find'));
    expect(await screen.findByTestId('cm-preview')).toHaveTextContent('external_teams.party_id: 2');
    await u.click(screen.getByTestId('cm-merge'));
    expect(await screen.findByTestId('cm-dialog')).toBeInTheDocument();
    await u.type(screen.getAllByRole('textbox').at(-1)!, 'entered twice');
    await u.click(screen.getByRole('button', { name: /confirm|save|apply/i }));
    expect(await screen.findByTestId('cm-done')).toHaveTextContent('Acme Telecom Ltd');
  });
});
