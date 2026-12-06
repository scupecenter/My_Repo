import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SupportTicketsCard } from './SupportTicketsCard';

describe('Support tickets switch (3400)', () => {
  it('is off by default; switching it on asks for a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<SupportTicketsCard />);
    const box = await screen.findByTestId('support-enabled', {}, { timeout: 8000 });
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('support-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('support-save'));
    expect(await screen.findByTestId('support-settings-dialog')).toBeInTheDocument();
  }, 30_000);
});
