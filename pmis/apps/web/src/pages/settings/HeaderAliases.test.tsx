import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { HeaderAliases } from './HeaderAliases';

describe('column names of a register import (mock API)', () => {
  it('lists the written names and adds one with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<HeaderAliases />);
    expect(await screen.findByTestId('ha-list')).toHaveTextContent('Candidate Name');
    await u.type(screen.getByTestId('ha-register'), 'acquisition');
    await u.type(screen.getByTestId('ha-template_header'), 'Candidate');
    await u.type(screen.getByTestId('ha-alias'), 'Site candidate');
    await u.click(screen.getByTestId('ha-add'));
    expect(await screen.findByTestId('ha-dialog')).toBeInTheDocument();
    await u.type(screen.getAllByRole('textbox').at(-1)!, 'the file names it so');
    await u.click(screen.getByRole('button', { name: /confirm|save|apply/i }));
    expect(await screen.findByText(/Site candidate/)).toBeInTheDocument();
  });
});
