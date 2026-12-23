import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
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
      expect((sec1 as HTMLInputElement).getAttribute('aria-checked') === 'true').toBe(true);
      expect((sec1 as HTMLInputElement).disabled).toBe(true);
      // every channel has its own column (9651), and a mandatory type is locked on all of them
      for (const ch of ['in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat']) {
        const box = screen.getByTestId(`npp-ch-security_alert-${ch}`) as HTMLInputElement;
        expect(box.getAttribute('aria-checked') === 'true').toBe(true);
        expect(box.disabled).toBe(true);
        expect(screen.getByTestId(`npp-ch-task_assigned-${ch}`)).toBeTruthy();
      }
      // turn one type's e-mail off, switch the schedule on, save
      // The mock keeps its state between the two runs, so nothing here depends on the order: read each box first, flip it, and expect the opposite once saved.
      const ch = locale === 'en' ? 'email' : 'in_app';
      const typeBox = await screen.findByTestId(`npp-ch-task_assigned-${ch}`, {}, { timeout: 10000 });
      const typeBefore = (typeBox as HTMLInputElement).getAttribute('aria-checked') === 'true';
      const dndBefore = (screen.getByTestId('npp-dnd-enabled') as HTMLInputElement).getAttribute('aria-checked') === 'true';
      await user.click(typeBox);
      await user.click(screen.getByTestId('npp-dnd-enabled'));
      await user.click(screen.getByTestId('npp-save'));
      // the save is done when the button is disabled again (nothing left to save)
      await waitFor(() => expect((screen.getByTestId('npp-save') as HTMLButtonElement).disabled).toBe(true), { timeout: 10000 });
      expect((screen.getByTestId(`npp-ch-task_assigned-${ch}`) as HTMLInputElement).getAttribute('aria-checked') === 'true').toBe(!typeBefore);
      expect((screen.getByTestId('npp-dnd-enabled') as HTMLInputElement).getAttribute('aria-checked') === 'true').toBe(!dndBefore);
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

  it('a per-type choice on a channel beyond bell/e-mail is saved and read back (9651)', async () => {
    await signIn('pm');
    const user = userEvent.setup();
    renderApp(<App />, { route: '/profile', locale: 'en' });
    const box = await screen.findByTestId('npp-ch-approval_due-whatsapp', {}, { timeout: 10000 }) as HTMLInputElement;
    const before = box.getAttribute('aria-checked') === 'true';
    await user.click(box);
    await user.click(screen.getByTestId('npp-save'));
    await waitFor(() => expect((screen.getByTestId('npp-save') as HTMLButtonElement).disabled).toBe(true), { timeout: 10000 });
    expect((screen.getByTestId('npp-ch-approval_due-whatsapp') as HTMLInputElement).getAttribute('aria-checked') === 'true').toBe(!before);
    const prefs = await api.get<{ types: { code: string; channels: Record<string, boolean> }[] }>('/me/notification-prefs');
    expect(prefs.types.find((x) => x.code === 'approval_due')!.channels.whatsapp).toBe(!before);
  }, 45_000);

  it('my phone: the opt-out shows only when the organisation sends to the recipient, and is saved for me', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/profile', locale: 'en' });
    await screen.findByTestId('profile-notifications', {}, { timeout: 10000 });
    // the organisation has not turned any recipient channel on: nothing to opt out of
    expect(screen.queryByTestId('npp-phone')).toBeNull();
  }, 30_000);

  it('my phone: with WhatsApp sent to the recipient, the person can opt out and it is read back', async () => {
    await signIn('pm');
    await api.put('/settings/integrations/outbound/channels/whatsapp', { body: { reason: 'Activate for the test', enabled: true, provider: 'default', sender: '+218910000000', secret: 'provider-key-123', to_recipient: true, templates: {}, max_attempts: 3, backoff_minutes: [1, 5, 30] } });
    const user = userEvent.setup();
    renderApp(<App />, { route: '/profile', locale: 'en' });
    const box = await screen.findByTestId('npp-optout-whatsapp', {}, { timeout: 10000 });
    expect((box as HTMLInputElement).getAttribute('aria-checked') === 'true').toBe(true);
    expect((screen.getByTestId('npp-optout-sms') as HTMLInputElement).disabled).toBe(true);
    await user.click(box);
    await user.click(screen.getByTestId('npp-save'));
    await waitFor(() => expect((screen.getByTestId('npp-save') as HTMLButtonElement).disabled).toBe(true), { timeout: 10000 });
    expect((screen.getByTestId('npp-optout-whatsapp') as HTMLInputElement).getAttribute('aria-checked') === 'true').toBe(false);
    const prefs = await api.get<{ channel_optout: string[] }>('/me/notification-prefs');
    expect(prefs.channel_optout).toEqual(['whatsapp']);
  }, 45_000);
});
