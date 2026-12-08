import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { EmailInSettings } from '@/api/types';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Security > Email-in (N-064, 0901 / 0.15.901): the inbound-mail door and the review drafts. */
const page = (path: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: path });

describe('Email-in', () => {
  it('is off by default, and a System Admin turns it on with a token, an allowlist, a reason and a step-up', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    page('/admin/settings/security/emailin');
    await screen.findByTestId('page-email-in');
    expect(screen.getByTestId('emailin-save')).toBeDisabled();
    await u.click(screen.getByTestId('emailin-enabled'));
    await u.type(screen.getByTestId('emailin-token'), 'gw-shared-token-0123456789');
    await u.type(screen.getByTestId('emailin-allowlist'), 'site.agent@example.com');
    expect(screen.getByTestId('emailin-save')).toBeEnabled();
    await u.click(screen.getByTestId('emailin-save'));
    const dialog = await screen.findByTestId('emailin-dialog');
    expect(dialog.textContent).toContain('Switch inbound mail on');
    await u.type(screen.getByTestId('emailin-dialog-reason'), 'Start the site reports inbox');
    await u.click(screen.getByTestId('emailin-dialog-submit'));
    await screen.findByTestId('toast');
    await waitFor(async () => {
      const s = await api.get<EmailInSettings>('/settings/email-in-settings');
      expect(s.enabled).toBe(true);
      expect(s.has_token).toBe(true);
      expect(s.allowlist).toEqual(['site.agent@example.com']);
    });
  });

  it('enabling without a token of 16 characters is refused', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    page('/admin/settings/security/emailin');
    await screen.findByTestId('page-email-in');
    const before = await api.get<EmailInSettings>('/settings/email-in-settings');
    const cb = screen.getByTestId('emailin-enabled');
    if (!(cb instanceof HTMLInputElement) || !cb.checked) await u.click(cb);
    await u.type(screen.getByTestId('emailin-token'), 'short');
    await u.click(screen.getByTestId('emailin-save'));
    await screen.findByTestId('emailin-dialog');
    await u.type(screen.getByTestId('emailin-dialog-reason'), 'Try without a real token');
    await u.click(screen.getByTestId('emailin-dialog-submit'));
    await screen.findByTestId('emailin-dialog-error');
    expect((await api.get<EmailInSettings>('/settings/email-in-settings')).version).toBe(before.version);
  });

  it('a reviewer opens a pending draft and discards it with a note', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/security/emailin');
    await screen.findByTestId('page-email-in');
    const table = await screen.findByTestId('emailin-table');
    expect(table.textContent).toContain('Pump station access blocked');
    const id = (await screen.findAllByTestId(/^emailin-open-/))[0]!.getAttribute('data-testid')!.replace('emailin-open-', '');
    await u.click(screen.getByTestId(`emailin-open-${id}`));
    const dialog = await screen.findByTestId('emailin-review');
    expect(dialog.textContent).toContain('The access road to the pump station');
    await u.type(screen.getByTestId('emailin-review-reason'), 'Handled by the site team already');
    await u.click(screen.getByTestId('emailin-review-submit'));
    await screen.findByTestId('toast');
    await waitFor(async () => {
      const d = await api.get<{ items: { id: string; status: string }[] }>('/settings/email-in-drafts');
      expect(d.items.find((x) => x.id === id)?.status).toBe('discarded');
    });
  });
});
