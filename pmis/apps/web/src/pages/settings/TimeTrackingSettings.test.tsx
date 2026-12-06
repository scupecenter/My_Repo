import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { TimeTrackingSettings } from './TimeTrackingSettings';

/** Port of N-056 (migration 8310): lock_days (now enforced server-side) reaches 90 days in Settings > Screens > Time tracking. */
describe('Settings > Time tracking (lock window)', () => {
  it('saves a lock_days up to 90 in the time_tracking section', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<TimeTrackingSettings />);
    expect(await screen.findByTestId('tts-lock_days')).toHaveValue(7);
    await u.click(screen.getByTestId('tts-enabled'));
    await u.clear(screen.getByTestId('tts-lock_days'));
    await u.type(screen.getByTestId('tts-lock_days'), '45');
    await u.click(screen.getByTestId('tts-save'));
    await u.type(await screen.findByTestId('tts-dialog-reason'), 'field window');
    await u.click(screen.getByTestId('tts-dialog-submit'));
    await waitFor(async () => {
      const s = await api.get<{ sections: { time_tracking: { enabled: boolean; lock_days: number } } }>('/settings/ui-features');
      expect(s.sections.time_tracking).toMatchObject({ enabled: true, lock_days: 45 });
    });
  });
});
