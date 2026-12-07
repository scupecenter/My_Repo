import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { WikiPage, WikiPagesSettings } from '@/api/wiki';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';
import { Wiki } from './Wiki';

const REASON = 'Pages for the field teams';
const renderWiki = (route = '/wiki') => renderApp(<Routes><Route path="/wiki" element={<Wiki />} /><Route path="/wiki/:id" element={<Wiki />} /></Routes>, { route });
const PAGE = (over: Record<string, unknown> = {}) => ({
  team: 'HSE', title: 'Tower climb SOP',
  body: [{ type: 'h1', text: 'Safety' }, { type: 'p', text: 'Wear a harness.' }, { type: 'ul', items: ['helmet', 'boots'] }],
  ...over,
});

/** Wiki (FT-08, 4250 + 8066): the knowledge base linked to sites. A writer creates, edits and hides; a page keeps its
 * history; search finds the text; the settings switch stops writing. */
describe('Wiki pages', () => {
  it('renders the body blocks as formatted text: a heading, a paragraph and a bullet list', async () => {
    await signIn('pm');
    const made = await api.post<WikiPage>('/wiki', { body: PAGE() });
    renderWiki(`/wiki/${made.id}`);
    expect(await screen.findByRole('heading', { name: 'Safety' })).toBeInTheDocument();
    expect(screen.getByText('Wear a harness.')).toBeInTheDocument();
    expect(screen.getByText('helmet')).toBeInTheDocument();
  });

  it('a writer creates a page, finds it by search, edits it (history appears) and hides it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const made = await api.post<WikiPage>('/wiki', { body: PAGE({ title: 'Lifting plan' }) });
    const { unmount } = renderWiki(`/wiki/${made.id}`);
    expect(await screen.findByTestId('wiki-page')).toBeInTheDocument();
    await u.click(await screen.findByTestId('wiki-edit'));
    const title = screen.getByTestId('wiki-title');
    await u.clear(title);
    await u.type(title, 'Lifting plan v2');
    await u.click(screen.getByTestId('wiki-save'));
    await waitFor(async () => expect((await api.get<WikiPage>(`/wiki/${made.id}`)).title).toBe('Lifting plan v2'));
    expect(await screen.findByTestId('wiki-history')).toBeInTheDocument();
    expect(screen.getByTestId('wiki-history-1')).toHaveTextContent('Lifting plan');
    await u.type(screen.getByTestId('wiki-search'), 'harness');
    expect(await screen.findByTestId(`wiki-row-${made.id}`)).toBeInTheDocument();
    await u.clear(screen.getByTestId('wiki-search'));
    await u.type(screen.getByTestId('wiki-search'), 'no such page text');
    await waitFor(() => expect(screen.queryByTestId(`wiki-row-${made.id}`)).toBeNull());
    await u.clear(screen.getByTestId('wiki-search'));
    window.confirm = () => true;
    await u.click(await screen.findByTestId('wiki-hide'));
    await waitFor(async () => expect((await api.get<{ items: WikiPage[] }>('/wiki')).items.map((p) => p.id)).not.toContain(made.id));
    unmount();
  });

  it('the list can be limited to the pages about one site, and the filter clears', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const sites = await api.get<{ items: { id: string; site_code: string }[] }>('/sites', { query: { limit: 1 } });
    const site = sites.items[0]!;
    const about = await api.post<WikiPage>('/wiki', { body: PAGE({ title: 'About one site', site_ids: [site.id] }) });
    const other = await api.post<WikiPage>('/wiki', { body: PAGE({ title: 'About no site' }) });
    renderWiki();
    await u.click(await screen.findByTestId('reg-site-search'));
    await u.type(screen.getByTestId('reg-site-search'), site.site_code);
    await u.click(await screen.findByTestId(`reg-site-opt-${site.site_code}`));
    expect(await screen.findByTestId('wiki-filter-site')).toHaveTextContent(site.site_code);
    expect(await screen.findByTestId(`wiki-row-${about.id}`)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId(`wiki-row-${other.id}`)).toBeNull());
    await u.click(screen.getByTestId('wiki-filter-clear'));
    await waitFor(() => expect(screen.queryByTestId('wiki-filter-site')).toBeNull());
  });

  it('refuses a stale version and a long title, and a non-writer sees no writing buttons', async () => {
    await signIn('pm');
    const made = await api.post<WikiPage>('/wiki', { body: PAGE({ title: 'Rule' }) });
    await api.put(`/wiki/${made.id}`, { version: 1, body: PAGE({ title: 'Rule two' }) });
    await expect(api.put(`/wiki/${made.id}`, { version: 1, body: PAGE({ title: 'Rule three' }) })).rejects.toMatchObject({ status: 412 });
    await expect(api.post('/wiki', { body: PAGE({ title: 'x'.repeat(121) }) })).rejects.toMatchObject({ status: 422 });
    await signIn('engineer');
    renderWiki(`/wiki/${made.id}`);
    await screen.findByTestId('wiki-page');
    expect(screen.queryByTestId('wiki-edit')).toBeNull();
    expect(screen.queryByTestId('wiki-new')).toBeNull();
    expect(screen.queryByTestId('wiki-hide')).toBeNull();
  });

  it('the settings section switches writing off with a reason and a step-up, and is listed under Documents', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    const { unmount } = renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/documents/pages' });
    await screen.findByTestId('page-wiki-settings');
    expect(screen.getByTestId('wiki-save')).toBeDisabled();
    await u.click(screen.getByTestId('wiki-enabled'));
    await u.click(screen.getByTestId('wiki-save'));
    await u.type(await screen.findByTestId('wiki-dialog-reason'), REASON);
    await u.click(screen.getByTestId('wiki-dialog-submit'));
    await waitFor(async () => expect((await api.get<WikiPagesSettings>('/settings/wiki-pages')).enabled).toBe(false));
    await expect(api.post('/wiki', { body: PAGE() })).rejects.toMatchObject({ status: 409 });
    unmount();
    renderWiki();
    expect(await screen.findByTestId('wiki-off')).toBeInTheDocument();
    expect(screen.queryByTestId('wiki-new')).toBeNull();
  });
});
