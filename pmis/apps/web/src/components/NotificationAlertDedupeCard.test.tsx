import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { NotificationAlertDedupeCard } from '@/components/NotificationAlertDedupeCard';
import { renderApp, signIn } from '@/test/utils';

// 9653: grouping starts off, urgent bypass is locked on, saved with a reason, EN and AR.
describe('NotificationAlertDedupeCard', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`turns grouping on with a reason (${locale})`, async () => {
      await signIn('pm');
      const before = await api.get<{ version: number; enabled: boolean; urgent_bypass: boolean }>('/admin/notification-alert-dedupe');
      renderApp(<NotificationAlertDedupeCard />, { locale });
      const user = userEvent.setup();
      await screen.findByTestId('np-alert-dedupe', {}, { timeout: 10000 });
      expect((screen.getByTestId('ad-urgent-bypass') as HTMLInputElement).disabled).toBe(true);
      expect((screen.getByTestId('ad-urgent-bypass') as HTMLInputElement).checked).toBe(true);
      expect((screen.getByTestId('ad-save') as HTMLButtonElement).disabled).toBe(true);
      await user.click(screen.getByTestId('ad-enabled'));
      await user.click(screen.getByTestId('ad-save'));
      await user.type(await screen.findByTestId('ad-dialog-reason'), 'Group repeated same-state alerts');
      await user.click(screen.getByTestId('ad-dialog-submit'));
      await waitFor(async () => {
        const now = await api.get<{ version: number; enabled: boolean; urgent_bypass: boolean }>('/admin/notification-alert-dedupe');
        expect(now.version).toBe(before.version + 1);
        expect(now.enabled).toBe(!before.enabled);
        expect(now.urgent_bypass).toBe(true);
      }, { timeout: 10000 });
    }, 45_000);
  }
});
