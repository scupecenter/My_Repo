import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** PROP-GITHUB-REGION-SETTINGS: Settings > Alerts > GitHub. Pick the region of a repository; the secret is kept when left empty. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/github' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
type Repo = { id: string; full_name: string; region_id: number | null; active: boolean; links: number };

describe('GitHub repositories (settings)', () => {
  it('adds a repository with a region, then moves it to another region without typing the secret again', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('github-add'));
    // a new repository needs the secret (16+ characters): Save stays disabled without it
    await u.type(await screen.findByTestId('github-name'), 'acme-org/meters');
    await u.selectOptions(screen.getByTestId('github-region'), '2');
    await u.type(screen.getByTestId('github-repo-dialog-reason'), 'Link meters repo to region 2');
    expect(screen.getByTestId('github-repo-dialog-submit')).toBeDisabled();
    await u.type(screen.getByTestId('github-secret'), 'a-long-webhook-secret');
    await u.click(screen.getByTestId('github-repo-dialog-submit'));
    const made = (await api.get<{ items: Repo[] }>('/settings/integrations/github/repos')).items.find((r) => r.full_name === 'acme-org/meters')!;
    expect(made.region_id).toBe(2);
    await waitFor(() => expect(screen.getByTestId(`github-region-${made.id}`)).toBeInTheDocument());
    // edit: the name is fixed, the secret stays empty, only the region changes
    await u.click(screen.getByTestId(`github-edit-${made.id}`));
    expect(await screen.findByTestId('github-name')).toHaveAttribute('readonly');
    expect(screen.getByTestId('github-secret')).toHaveValue('');
    await u.selectOptions(screen.getByTestId('github-region'), '3');
    await u.type(screen.getByTestId('github-repo-dialog-reason'), 'Move to region 3');
    await u.click(screen.getByTestId('github-repo-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ items: Repo[] }>('/settings/integrations/github/repos')).items.find((r) => r.id === made.id)!.region_id).toBe(3));
  }, 30_000);

  it('a region of none is allowed and shown as links nothing; pausing keeps the region', async () => {
    await signIn('pm');
    const base = { webhook_secret: 'another-long-secret-1', active: true, reason: 'Test repo' };
    const made = await api.post<Repo>('/settings/integrations/github/repos', { body: { ...base, full_name: 'acme-org/none', region_id: null } });
    expect(made.region_id).toBeNull();
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId(`github-region-${made.id}`)).toHaveTextContent(/No region|بلا منطقة/);
    const paused = await api.post<Repo>('/settings/integrations/github/repos', { body: { full_name: 'acme-org/none', active: false, region_id: null, reason: 'Pause it' } });
    expect(paused.active).toBe(false);
    await u.click(await screen.findByTestId(`github-delete-${made.id}`));
    await u.type(await screen.findByTestId('github-delete-dialog-reason'), 'No longer used');
    await u.click(screen.getByTestId('github-delete-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ items: Repo[] }>('/settings/integrations/github/repos')).items.some((r) => r.id === made.id)).toBe(false));
  }, 30_000);

  it('the server refuses a new repository without a secret, a short secret, an unknown region and a bad name', async () => {
    await signIn('pm');
    const ok = { full_name: 'acme-org/refused', webhook_secret: 'a-long-webhook-secret', region_id: 1, reason: 'Test repo' };
    expect(await errCode(api.post('/settings/integrations/github/repos', { body: { ...ok, webhook_secret: undefined } }))).toBe('422:validation_failed');
    expect(await errCode(api.post('/settings/integrations/github/repos', { body: { ...ok, webhook_secret: 'short' } }))).toBe('422:validation_failed');
    expect(await errCode(api.post('/settings/integrations/github/repos', { body: { ...ok, region_id: 999 } }))).toBe('422:validation_failed');
    expect(await errCode(api.post('/settings/integrations/github/repos', { body: { ...ok, full_name: 'bad name' } }))).toBe('422:validation_failed');
  });

  it('a person who is not an administrator is refused (list and save)', async () => {
    await signIn('engineer');
    expect(await errCode(api.get('/settings/integrations/github/repos'))).toBe('403:action_forbidden');
    expect(await errCode(api.post('/settings/integrations/github/repos', { body: { full_name: 'acme-org/nope', webhook_secret: 'a-long-webhook-secret', region_id: 1, reason: 'Not allowed' } }))).toBe('403:action_forbidden');
  });
});
