import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** GAP2-05 (migration 8910): Settings > Security > Identity. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('identity page', () => {
  it('shows the four panels', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/identity' });
    expect(await screen.findByTestId('identity-entra')).toBeInTheDocument();
    expect(await screen.findByTestId('identity-saml')).toBeInTheDocument();
    expect(await screen.findByTestId('identity-scim')).toBeInTheDocument();
    expect(await screen.findByTestId('page-sso')).toBeInTheDocument();
  }, 30_000);

  it('the preset needs a reason and a tenant while on, and a carrier only while on', async () => {
    await signIn('pm');
    const cur = await api.get<{ config: Record<string, unknown>; version: number }>('/settings/m365-sso');
    expect(cur.config.enabled).toBe(false);
    expect(await errCode(api.put('/settings/m365-sso', { version: cur.version, body: { config: { ...cur.config, enabled: true, tenant_id: '' }, reason: 'turn on' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/m365-sso', { version: cur.version, body: { config: { ...cur.config, oidc_enabled: true }, reason: 'turn on' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/m365-sso', { version: cur.version + 5, body: { config: cur.config, reason: 'turn on' } }))).toBe('412:precondition_failed');
  }, 30_000);
});
