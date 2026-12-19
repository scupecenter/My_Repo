import { screen, waitFor, within } from '@testing-library/react';

import userEvent from '@testing-library/user-event';

import { http, HttpResponse } from 'msw';

import { Route, Routes } from 'react-router-dom';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { API_BASE } from '@/api/client';

import { server } from '@/mocks/server';

import { renderApp, signIn } from '@/test/utils';

import { SettingsRoutes } from './Settings';

import { generateVapidKeyPair } from './vapidKeygen';

/**
 * Audit gap #6: Settings > Alerts > Web push can generate a fresh VAPID key pair in the admin's browser
 * (Web Crypto, ECDH P-256). Generation fills the public/private entry fields; saving stores the private
 * key sealed and write-only, and switching on and saving activates web push with no server file and no
 * restart.
 */

const PUB_BYTES = new Uint8Array(65);
PUB_BYTES[0] = 4;
for (let i = 1; i < 65; i++) PUB_BYTES[i] = i;
const PUB_B64 = 'BAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4vMDEyMzQ1Njc4OTo7PD0-P0A';
const PRIV_D = 'A'.repeat(43);

const fakeSubtle = {
  generateKey: async () => ({ publicKey: 'pub', privateKey: 'priv' }),
  exportKey: async (format: string) => (format === 'raw' ? PUB_BYTES.buffer : { d: PRIV_D }),
} as unknown as SubtleCrypto;

const push = () =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/push' });

afterEach(() => { vi.unstubAllGlobals(); });

describe('vapidKeygen', () => {
  it('generates an 87-char public key and a 43-char private key', async () => {
    const pair = await generateVapidKeyPair(fakeSubtle);
    expect(pair.publicKey).toBe(PUB_B64);
    expect(pair.publicKey).toHaveLength(87);
    expect(pair.privateKey).toBe(PRIV_D);
    expect(pair.privateKey).toHaveLength(43);
  });

  it('refuses when Web Crypto is unavailable', async () => {
    vi.stubGlobal('crypto', {});
    await expect(generateVapidKeyPair()).rejects.toThrow(/secure context/i);
  });
});

describe('Settings > Alerts > Web push: VAPID key generation', () => {
  it('generates a pair in the browser, fills the key fields and saves the private key sealed', async () => {
    vi.stubGlobal('crypto', { subtle: fakeSubtle });
    server.use(http.get(`${API_BASE}/admin/web-push`, () => HttpResponse.json({ enabled: false, subscriptions: 0, users: 0, last_pushed_at: null })));

    let saved: Record<string, unknown> | null = null;

    server.use(http.put(`${API_BASE}/admin/web-push/transport`, async ({ request }) => {
      saved = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json({ channel: 'vapid', enabled: true, config: { public_key: PUB_B64, subject: 'mailto:admin@example.com' }, has_secret: true, version: 1, updated_at: null, effective_enabled: true, activation_gate: 'open' });
    }));

    await signIn('pm');

    push();

    expect(await screen.findByTestId('wps-off')).toBeInTheDocument();

    const sec = screen.getByTestId('wps-generate');

    const u = userEvent.setup();

    // The generator stays disabled until the stored settings have loaded.
    await waitFor(() => expect(within(sec).getByTestId('wps-generate-btn')).toBeEnabled());
    await u.click(within(sec).getByTestId('wps-generate-btn'));

    await within(sec).findByTestId('wps-generated');

    // No duplicate generated-key display: the sealed fields below are the only copy.
    expect(screen.queryByTestId('wps-generated-public')).not.toBeInTheDocument();
    expect(screen.queryByTestId('wps-generated-private')).not.toBeInTheDocument();

    const form = screen.getByTestId('wps-vapid');

    expect(within(form).getByTestId('wps-public-key')).toHaveValue(PUB_B64);
    expect(within(form).getByTestId('wps-private-key')).toHaveValue(PRIV_D);

    await u.type(within(form).getByTestId('wps-subject'), 'mailto:admin@example.com');
    await u.type(within(form).getByTestId('wps-reason'), 'generate and store the VAPID keys');
    await u.click(within(form).getByTestId('wps-enabled'));
    await u.click(within(form).getByTestId('wps-check'));

    expect(await within(form).findByTestId('wps-checked')).toBeInTheDocument();
    expect(saved).toMatchObject({ enabled: true, secret: PRIV_D, config: { public_key: PUB_B64, subject: 'mailto:admin@example.com' } });
    expect(within(form).getByTestId('wps-private-key')).toHaveValue('');
  });

  it('asks for intentional confirmation before replacing stored keys', async () => {
    vi.stubGlobal('crypto', { subtle: fakeSubtle });
    const oldPublic = 'B'.repeat(87);
    server.use(
      http.get(`${API_BASE}/admin/web-push`, () => HttpResponse.json({ enabled: true, subscriptions: 1, users: 1, last_pushed_at: null })),
      http.get(`${API_BASE}/admin/web-push/transport`, () => HttpResponse.json({
        channel: 'vapid', enabled: true, config: { public_key: oldPublic, subject: 'mailto:old@example.com' },
        has_secret: true, version: 3, updated_at: null, effective_enabled: true, activation_gate: 'open',
      })),
    );

    await signIn('pm');

    push();

    const form = await screen.findByTestId('wps-vapid');
    expect(await within(form).findByDisplayValue(oldPublic)).toBeInTheDocument();

    const sec = screen.getByTestId('wps-generate');
    const u = userEvent.setup();

    // First click only arms the replacement warning; the stored pair is untouched.
    await u.click(within(sec).getByTestId('wps-generate-btn'));
    expect(await within(sec).findByTestId('wps-generate-confirm')).toBeInTheDocument();
    // The replacement warning shows exactly once, on the confirmation line only.
    expect(within(sec).getAllByText(/Generating a new pair replaces the keys/)).toHaveLength(1);
    expect(within(form).getByTestId('wps-public-key')).toHaveValue(oldPublic);
    expect(within(form).getByTestId('wps-private-key')).toHaveValue('');

    // The intentional second click generates and fills both fields as one pair.
    await u.click(within(sec).getByTestId('wps-generate-btn'));
    await within(sec).findByTestId('wps-generated');
    expect(within(form).getByTestId('wps-public-key')).toHaveValue(PUB_B64);
    expect(within(form).getByTestId('wps-private-key')).toHaveValue(PRIV_D);
  });

  it('keeps the generator disabled until stored settings load, so replacement confirmation cannot be bypassed in the load race', async () => {
    vi.stubGlobal('crypto', { subtle: fakeSubtle });
    const oldPublic = 'B'.repeat(87);
    let releaseStored!: () => void;
    const storedGate = new Promise<void>((resolve) => { releaseStored = resolve; });
    server.use(
      http.get(`${API_BASE}/admin/web-push`, () => HttpResponse.json({ enabled: true, subscriptions: 1, users: 1, last_pushed_at: null })),
      http.get(`${API_BASE}/admin/web-push/transport`, async () => {
        await storedGate;
        return HttpResponse.json({
          channel: 'vapid', enabled: true, config: { public_key: oldPublic, subject: 'mailto:old@example.com' },
          has_secret: true, version: 3, updated_at: null, effective_enabled: true, activation_gate: 'open',
        });
      }),
    );

    await signIn('pm');

    push();

    // The page renders from the admin query while stored settings are still in flight:
    // the generator must be disabled, so no pair can be generated before hasExisting is known.
    const sec = await screen.findByTestId('wps-generate');
    expect(within(sec).getByTestId('wps-generate-btn')).toBeDisabled();
    expect(within(sec).queryByTestId('wps-generated')).not.toBeInTheDocument();

    releaseStored();

    const form = await screen.findByTestId('wps-vapid');
    expect(await within(form).findByDisplayValue(oldPublic)).toBeInTheDocument();
    await waitFor(() => expect(within(sec).getByTestId('wps-generate-btn')).toBeEnabled());

    // Once stored keys are known, the first click only arms the replacement warning.
    const u = userEvent.setup();
    await u.click(within(sec).getByTestId('wps-generate-btn'));
    expect(await within(sec).findByTestId('wps-generate-confirm')).toBeInTheDocument();
    expect(within(sec).queryByTestId('wps-generated')).not.toBeInTheDocument();
    expect(within(form).getByTestId('wps-public-key')).toHaveValue(oldPublic);
    expect(within(form).getByTestId('wps-private-key')).toHaveValue('');
  });

  it('shows the translated error line, never the raw English Web Crypto message', async () => {
    vi.stubGlobal('crypto', {});
    server.use(http.get(`${API_BASE}/admin/web-push`, () => HttpResponse.json({ enabled: false, subscriptions: 0, users: 0, last_pushed_at: null })));

    await signIn('pm');

    push();

    const sec = await screen.findByTestId('wps-generate');
    await waitFor(() => expect(within(sec).getByTestId('wps-generate-btn')).toBeEnabled());
    const u = userEvent.setup();
    await u.click(within(sec).getByTestId('wps-generate-btn'));

    const err = await within(sec).findByTestId('wps-generate-error');
    expect(err).toHaveTextContent('The keys could not be generated in this browser.');
    expect(err).not.toHaveTextContent(/secure context/i);
    expect(within(sec).queryByTestId('wps-generated')).not.toBeInTheDocument();
  });
});
