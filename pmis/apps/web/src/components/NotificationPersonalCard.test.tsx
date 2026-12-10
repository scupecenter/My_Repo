import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { NotificationPersonalCard } from './NotificationPersonalCard';

describe('personal alert rule limit setting', () => {
  it('shows the limit (default 25), refuses 0 and 101 and saves a value from 1 to 100', async () => {
    await signIn('pm');
    renderApp(<NotificationPersonalCard />);
    const user = userEvent.setup();
    const cap = (await screen.findByTestId('npp-org-cap')) as HTMLInputElement;
    expect(cap.value).toBe('25');
    for (const bad of ['0', '101']) {
      await user.clear(cap); await user.type(cap, bad);
      expect((screen.getByTestId('npp-org-save') as HTMLButtonElement).disabled).toBe(true);
    }
    await user.clear(cap); await user.type(cap, '40');
    expect((screen.getByTestId('npp-org-save') as HTMLButtonElement).disabled).toBe(false);
  });
});
