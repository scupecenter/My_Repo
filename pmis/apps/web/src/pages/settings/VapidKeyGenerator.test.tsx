import { screen, within } from '@testing-library/react';

import userEvent from '@testing-library/user-event';

import { http, HttpResponse } from 'msw';

import { Route, Routes } from 'react-router-dom';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { API_BASE } from '@/api/client';

import { server } from '@/mocks/server';

import { renderApp, signIn } from '@/test/utils';

import { SettingsRoutes } from './Settings';

import { bytesToBase64Url, generateVapidKeyPair } from './vapidKeygen';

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
  it('encodes bytes as unpadded base64url', () => {
    expect(bytesToBase64Url(new Uint8Array([]))).toBe('');
    expect(bytesToBase64Url(new Uint8Array([0]))).toBe('AA');
    expect(bytesToBase64Url(new Uint8Array([104, 101, 108, 108, 111]))).toBe('aGVsbG8');
    expect(bytesToBase64Url(new Uint8Array([255, 255, 255]))).toBe('____');
    expect(bytesToBase64Url(PUB_BYTES)).toBe(PUB_B64);
  });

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

    await u.click(within(sec).getByTestId('wps-generate-btn'));

    const done = await within(sec).findByTestId('wps-generated');

    expect(within(done).getByTestId('wps-generated-public')).toHaveValue(PUB_B64);
    expect(within(done).getByTestId('wps-generated-private')).toHaveValue(PRIV_D);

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
});
