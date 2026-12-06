import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

// Item 4 / item 7 (contract 0.15.531): Profile > Notifications, EN and AR, against the mock door.
describe('Profile > Notifications (personal layer)', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`turns a type off, sets do-not-disturb, snoozes and sends a test (${locale})`, async () => {
      await signIn('pm');
      renderApp(<App />, { route: '/profile', locale });
      const user = userEvent.setup();
      const sec = await screen.findByTestId('profile-notifications', {}, { timeout: 10000 });
      expect(sec).toBeTruthy();
      // a mandatory type is on and cannot be changed
      const sec1 = await screen.findByTestId('npp-ch-security_alert-email', {}, { timeout: 10000 });
      expect((sec1 as HTMLInputElement).checked).toBe(true);
      expect((sec1 as HTMLInputElement).disabled).toBe(true);
      // turn one type's e-mail off, switch the schedule on, save
      // The mock keeps its state between the two runs, so nothing here depends on the order: read each box first, flip it, and expect the opposite once saved.
      const ch = locale === 'en' ? 'email' : 'in_app';
      const typeBox = await screen.findByTestId(`npp-ch-task_assigned-${ch}`, {}, { timeout: 10000 });
      const typeBefore = (typeBox as HTMLInputElement).checked;
      const dndBefore = (screen.getByTestId('npp-dnd-enabled') as HTMLInputElement).checked;
      await user.click(typeBox);
      await user.click(screen.getByTestId('npp-dnd-enabled'));
      await user.click(screen.getByTestId('npp-save'));
      // the save is done when the button is disabled again (nothing left to save)
      await waitFor(() => expect((screen.getByTestId('npp-save') as HTMLButtonElement).disabled).toBe(true), { timeout: 10000 });
      expect((screen.getByTestId(`npp-ch-task_assigned-${ch}`) as HTMLInputElement).checked).toBe(!typeBefore);
      expect((screen.getByTestId('npp-dnd-enabled') as HTMLInputElement).checked).toBe(!dndBefore);
      // the digest choice is saved by the select and read back
      await user.selectOptions(screen.getByTestId('npp-digest-select'), 'weekly');
      await waitFor(() => expect((screen.getByTestId('npp-digest-select') as HTMLSelectElement).value).toBe('weekly'), { timeout: 10000 });
      // snooze puts the person in quiet time, clear ends it
      await user.click(screen.getByTestId('npp-snooze-1'));
      await waitFor(() => expect(screen.getByTestId('npp-quiet-state').textContent).toMatch(locale === 'en' ? /Quiet now/ : /وقت هدوء الآن/));
      await user.click(screen.getByTestId('npp-snooze-clear'));
      await waitFor(() => expect(screen.getByTestId('npp-quiet-state').textContent).toMatch(locale === 'en' ? /Not in quiet time/ : /ليس وقت هدوء/));
      // the test notice
      await user.click(screen.getByTestId('npp-test'));
      await waitFor(() => expect((screen.getByTestId('npp-test') as HTMLButtonElement).disabled).toBe(false));
      expect(screen.getByTestId('npp-held-none')).toBeTruthy();
    }, 45_000);
  }

  it('builds a personal alert rule and switches it off', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/profile', locale: 'en' });
    const user = userEvent.setup();
    await screen.findByTestId('my-rules');
    await user.clear(await screen.findByTestId('my-rule-days'));
    await user.type(screen.getByTestId('my-rule-days'), '5');
    await user.type(screen.getByTestId('my-rule-label'), 'Stale entries');
    await user.click(screen.getByTestId('my-rule-add'));
    const row = await screen.findByText('Stale entries');
    const box = row.closest('li')?.querySelector('input[type=checkbox]') as HTMLInputElement;
    expect(box.checked).toBe(true);
    await user.click(box);
    await waitFor(() => expect((screen.getByText('Stale entries').closest('li')?.querySelector('input[type=checkbox]') as HTMLInputElement).checked).toBe(false));
  });
});
