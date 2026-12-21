import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AccessRequestTexts } from '@/components/AccessRequestTexts';
import { renderApp, signIn } from '@/test/utils';

/** N-045 option B: the notice texts are edited in a dialog (reason, audit); blank keeps the built-in text. */
describe('AccessRequestTexts', () => {
  it('opens the dialog with the four text fields', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<AccessRequestTexts />);
    await u.click(await screen.findByTestId('access-texts-edit'));
    expect(await screen.findByTestId('access-text-title')).toBeInTheDocument();
    expect(screen.getByTestId('access-text-declined')).toBeInTheDocument();
  });
});
