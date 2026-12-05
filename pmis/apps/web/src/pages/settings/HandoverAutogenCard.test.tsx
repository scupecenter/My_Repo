import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { HandoverAutogenCard } from './HandoverAutogenCard';

describe('Handover auto-generation switch (G-14)', () => {
  it('is off by default; switching it on asks for a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<HandoverAutogenCard />);
    const box = await screen.findByTestId('handover-enabled', {}, { timeout: 8000 });
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('handover-save')).toBeDisabled();
    expect(screen.getByTestId('handover-empty')).toBeInTheDocument();
    await u.click(box);
    await u.click(screen.getByTestId('handover-save'));
    expect(await screen.findByTestId('handover-dialog')).toBeInTheDocument();
  }, 30_000);
});
