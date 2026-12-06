import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { TimeTrackingSettings } from './TimeTrackingSettings';

/** Port of N-056 (migration 8310): the edit window and the day cap in Settings > Screens > Time tracking. */
describe('Settings > Time tracking (edit window and day cap)', () => {
  it('shows edit_days and max_day_minutes and saves them in the time_tracking section', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<TimeTrackingSettings />);
    expect(await screen.findByTestId('tts-edit_days')).toHaveValue(14);
    expect(screen.getByTestId('tts-max_day_minutes')).toHaveValue(960);
    await u.click(screen.getByTestId('tts-enabled'));
    await u.clear(screen.getByTestId('tts-edit_days'));
    await u.type(screen.getByTestId('tts-edit_days'), '21');
    await u.clear(screen.getByTestId('tts-max_day_minutes'));
    await u.type(screen.getByTestId('tts-max_day_minutes'), '720');
    await u.click(screen.getByTestId('tts-save'));
    await u.type(await screen.findByTestId('tts-dialog-reason'), 'field window');
    await u.click(screen.getByTestId('tts-dialog-submit'));
    await waitFor(async () => {
      const s = await api.get<{ sections: { time_tracking: { enabled: boolean; edit_days: number; max_day_minutes: number } } }>('/settings/ui-features');
      expect(s.sections.time_tracking).toMatchObject({ enabled: true, edit_days: 21, max_day_minutes: 720 });
    });
  });
});
