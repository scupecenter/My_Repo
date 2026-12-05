import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { SiteTemplates } from '@/api/siteTemplates';
import { renderApp, signIn } from '@/test/utils';
import { NewSite } from '../NewSite';
import { SettingsRoutes } from './Settings';

/** Site templates library (migration 8027, FT-20): empty and OFF by default, saved with a reason and If-Match, validated; the New site form fills only empty fields. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const tpl = { id: 'new-build', name: 'New build', enabled: true, values: { delivery_scenario: 'expansion', scope_tower_erection: 'yes', site_type: 'Greenfield' } };

describe('Site templates (Settings, Data)', () => {
  it('is empty by default, validates templates, and lists only the enabled ones for the form', async () => {
    await signIn('pm');
    const cfg = await api.get<SiteTemplates>('/settings/site-templates');
    expect(cfg.templates).toEqual([]);
    expect(cfg.version).toBe(0);
    expect(await api.get<{ items: unknown[] }>('/site-templates')).toEqual({ items: [] });
    const put = (version: number, templates: unknown[], reason = 'site templates test') => api.put<SiteTemplates>('/settings/site-templates', { version, body: { reason, templates } });
    expect(await errCode(put(5, [tpl]))).toBe('412:precondition_failed');
    expect(await errCode(put(0, [tpl], 'x'))).toBe('422:validation_failed');
    expect(await errCode(put(0, [{ ...tpl, values: { site_code: 'TR001' } }]))).toBe('422:validation_failed');
    expect(await errCode(put(0, [{ ...tpl, values: { scope_tower_erection: 'maybe' } }]))).toBe('422:validation_failed');
    expect(await errCode(put(0, [{ ...tpl, values: {} }]))).toBe('422:validation_failed');
    expect(await errCode(put(0, [tpl, tpl]))).toBe('422:validation_failed');
    await put(0, [tpl, { id: 'off', name: 'Off', enabled: false, values: { site_type: 'X' } }]);
    expect((await api.get<{ items: { id: string }[] }>('/site-templates')).items.map((x) => x.id)).toEqual(['new-build']);
  });

  it('shows the screen with no templates, adds one and saves it with a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/site-templates' });
    const u = userEvent.setup();
    expect(await screen.findByTestId('sitetpl-off')).toBeInTheDocument();
    await u.click(screen.getByTestId('sitetpl-add'));
    expect(await screen.findByTestId('sitetpl-row-0')).toBeInTheDocument();
    expect(screen.getByTestId('sitetpl-save')).toBeDisabled();
    await u.type(screen.getByTestId('sitetpl-name-0'), 'Rooftop');
    await u.type(screen.getByTestId('sitetpl-site_type-0'), 'Rooftop');
    await u.click(screen.getByTestId('sitetpl-enabled-0'));
    await u.click(screen.getByTestId('sitetpl-save'));
    await u.type(await screen.findByTestId('sitetpl-dialog-reason'), 'first template from the screen');
    await u.click(screen.getByTestId('sitetpl-dialog-submit'));
    await waitFor(async () => expect((await api.get<SiteTemplates>('/settings/site-templates')).templates).toHaveLength(1));
    expect((await api.get<SiteTemplates>('/settings/site-templates')).templates[0]).toMatchObject({ name: 'Rooftop', enabled: true, values: { site_type: 'Rooftop' } });
  });

  it('the New site form fills only the empty fields from the picked template', async () => {
    await signIn('pm');
    await api.put('/settings/site-templates', { version: 0, body: { reason: 'template for the form', templates: [tpl] } });
    renderApp(<Routes><Route path="/sites/new" element={<NewSite />} /></Routes>, { route: '/sites/new' });
    const u = userEvent.setup();
    await u.type(await screen.findByTestId('ns-site_type'), 'Mine');
    await u.selectOptions(await screen.findByTestId('ns-template-select'), 'new-build');
    expect(await screen.findByTestId('ns-template-applied')).toHaveTextContent('New build');
    expect(screen.getByTestId('ns-site_type')).toHaveValue('Mine');
    expect(screen.getByTestId('ns-delivery_scenario')).toHaveValue('expansion');
    expect(screen.getByTestId('ns-scope_tower_erection')).toHaveValue('Yes');
    expect(screen.getByTestId('ns-site_code')).toHaveValue('');
  });
});
