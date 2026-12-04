import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { NotificationEscalationCard } from '@/components/NotificationEscalationCard';
import { renderApp, signIn } from '@/test/utils';

// FINAL-T5 (b), contract 0.15.1010: the escalation card against the mock door, EN and AR.
describe('NotificationEscalationCard', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`starts empty (off), adds a manager step and saves it with a reason (${locale})`, async () => {
      await signIn('pm');
      const before = await api.get<{ version: number; steps: unknown[] }>('/admin/notification-escalation');
      renderApp(<NotificationEscalationCard />, { locale });
      const user = userEvent.setup();
      await screen.findByTestId('np-escalation', {}, { timeout: 10000 });
      if (before.steps.length === 0) expect(screen.getByTestId('esc-empty')).toBeTruthy();
      expect((screen.getByTestId('esc-save') as HTMLButtonElement).disabled).toBe(true);
      await user.click(screen.getByTestId('esc-add'));
      const i = before.steps.length;
      await user.clear(screen.getByTestId(`esc-hours-${i}`));
      await user.type(screen.getByTestId(`esc-hours-${i}`), '12');
      await user.click(screen.getByTestId('esc-save'));
      await user.type(await screen.findByTestId('esc-dialog-reason'), 'Approvals wait too long');
      await user.click(screen.getByTestId('esc-dialog-submit'));
      await waitFor(async () => {
        const now = await api.get<{ version: number; steps: { kind: string; after_hours: number; to_manager?: boolean }[] }>('/admin/notification-escalation');
        expect(now.version).toBe(before.version + 1);
        expect(now.steps[i]).toMatchObject({ kind: 'approval_due', after_hours: 12, to_manager: true });
      }, { timeout: 10000 });
    }, 45_000);
  }
});
