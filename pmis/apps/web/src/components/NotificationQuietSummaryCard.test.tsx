import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { NotificationQuietSummaryCard } from '@/components/NotificationQuietSummaryCard';
import { renderApp, signIn } from '@/test/utils';

// FINAL-T5 (c), contract 0.15.1011: both switches start off and are saved with a reason, EN and AR.
describe('NotificationQuietSummaryCard', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`turns the quiet-time summary on with a reason (${locale})`, async () => {
      await signIn('pm');
      const before = await api.get<{ version: number; quiet_summary: boolean }>('/admin/notification-quiet-summary');
      renderApp(<NotificationQuietSummaryCard />, { locale });
      const user = userEvent.setup();
      await screen.findByTestId('np-quiet-summary', {}, { timeout: 10000 });
      expect((screen.getByTestId('qs-save') as HTMLButtonElement).disabled).toBe(true);
      await user.click(screen.getByTestId('qs-summary'));
      await user.click(screen.getByTestId('qs-save'));
      await user.type(await screen.findByTestId('qs-dialog-reason'), 'Fewer messages after quiet time');
      await user.click(screen.getByTestId('qs-dialog-submit'));
      await waitFor(async () => {
        const now = await api.get<{ version: number; quiet_summary: boolean }>('/admin/notification-quiet-summary');
        expect(now.version).toBe(before.version + 1);
        expect(now.quiet_summary).toBe(!before.quiet_summary);
      }, { timeout: 10000 });
    }, 45_000);
  }
});
