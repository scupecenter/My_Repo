import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Imports } from './Imports';

describe('file inbox rules (mock API)', () => {
  it('is on by default and is changed with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Imports />);
    expect(await screen.findByTestId('inbox-enabled')).toBeChecked();
    expect(screen.getByTestId('inbox-words-site')).toHaveValue('site, موقع');
    await u.clear(screen.getByTestId('inbox-min'));
    await u.type(screen.getByTestId('inbox-min'), '3');
    await u.click(screen.getByTestId('inbox-save'));
    expect(await screen.findByTestId('inbox-dialog')).toBeInTheDocument();
    await u.type(screen.getAllByRole("textbox").at(-1)!, 'only exact headers');
    await u.click(screen.getByRole('button', { name: /confirm|save|apply/i }));
    await waitFor(() => expect(screen.getByTestId('inbox-min')).toHaveValue(3));
  });
});
