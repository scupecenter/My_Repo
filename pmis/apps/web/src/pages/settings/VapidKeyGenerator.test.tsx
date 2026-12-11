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
 * (Web Crypto, ECDH P-256). The pair never leaves the page and is never sent to or stored by the server;
 * the admin copies it into the server environment file. Web push stays dormant until the keys exist there.
 * Entry, validation and Check on this page are open PR #3889; this PR adds only generation.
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
  it('generates a pair in the browser and shows the environment lines', async () => {
    vi.stubGlobal('crypto', { subtle: fakeSubtle });
    server.use(http.get(`${API_BASE}/admin/web-push`, () => HttpResponse.json({ enabled: false, subscriptions: 0, users: 0, last_pushed_at: null })));

    await signIn('pm');

    push();

    expect(await screen.findByTestId('wps-off')).toBeInTheDocument();

    const sec = screen.getByTestId('wps-generate');

    const u = userEvent.setup();

    await u.click(within(sec).getByTestId('wps-generate-btn'));

    const done = await within(sec).findByTestId('wps-generated');

    expect(within(done).getByTestId('wps-generated-public')).toHaveValue(PUB_B64);
    expect(within(done).getByTestId('wps-generated-private')).toHaveValue(PRIV_D);
    expect(done).toHaveTextContent(`VAPID_PUBLIC_KEY=${PUB_B64}`);
    expect(done).toHaveTextContent('VAPID_PRIVATE_KEY=••••••••');
  });
});
