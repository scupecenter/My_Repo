import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { WikiPage, WikiPagesSettings } from '@/api/types';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';
import { PageBody, Pages } from './Pages';

const REASON = 'Pages for the field teams';
const renderPages = (route = '/library/pages') => renderApp(<Routes><Route path="/library/pages" element={<Pages />} /><Route path="/library/pages/:id" element={<Pages />} /></Routes>, { route });

/** Pages (N-096, 8042): a wiki linked to sites. A writer creates, edits and hides; a page keeps its history; the settings switch stops writing. */
describe('Pages wiki', () => {
  it('renders # as a heading and - as a bullet, as plain text', () => {
    renderApp(<PageBody text={'# Safety\nWear a harness\n- helmet\n<b>x</b>'} />);
    expect(screen.getByRole('heading', { name: 'Safety' })).toBeInTheDocument();
    expect(screen.getByText('helmet')).toBeInTheDocument();
    expect(screen.getByText('<b>x</b>')).toBeInTheDocument();
  });

  it('a writer creates a page, finds it by search, edits it (history) and hides it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const { unmount } = renderPages();
    await u.click(await screen.findByTestId('wiki-new'));
    await u.type(screen.getByTestId('wiki-title'), 'Tower climb SOP');
    await u.type(screen.getByTestId('wiki-text'), 'Wear a harness.');
    await u.click(screen.getByTestId('wiki-submit'));
    const page = await screen.findByTestId('wiki-page');
    expect(page).toHaveTextContent('Tower climb SOP');
    await u.click(screen.getByTestId('wiki-edit'));
    await u.type(screen.getByTestId('wiki-text'), ' And a helmet.');
    await u.click(screen.getByTestId('wiki-submit'));
    await waitFor(() => expect(screen.getByTestId('wiki-body')).toHaveTextContent('And a helmet.'));
    expect(await screen.findByTestId('wiki-history')).toBeInTheDocument();
    await u.type(screen.getByTestId('wiki-search'), 'helmet');
    expect(await screen.findAllByText('Tower climb SOP')).not.toHaveLength(0);
    await u.clear(screen.getByTestId('wiki-search'));
    window.confirm = () => true;
    await u.click(screen.getByTestId('wiki-hide'));
    await waitFor(() => expect(screen.queryByTestId('wiki-page')).toBeNull());
    const list = await api.get<{ items: WikiPage[] }>('/wiki');
    expect(list.items.map((p) => p.title)).not.toContain('Tower climb SOP');
    unmount();
  });

  it('refuses a stale version and a long title, and a non-writer sees no writing buttons', async () => {
    await signIn('pm');
    const made = await api.post<WikiPage>('/wiki', { body: { team: 'Field', title: 'Rule', body: [{ text: 'a' }] } });
    await api.put(`/wiki/${made.id}`, { body: { team: 'Field', title: 'Rule', body: [{ text: 'b' }] }, version: 1 });
    await expect(api.put(`/wiki/${made.id}`, { body: { team: 'Field', title: 'Rule', body: [{ text: 'c' }] }, version: 1 })).rejects.toMatchObject({ status: 412 });
    await expect(api.post('/wiki', { body: { team: 'Field', title: 'x'.repeat(121), body: [{ text: 'a' }] } })).rejects.toMatchObject({ status: 422 });
    await signIn('engineer');
    renderPages(`/library/pages/${made.id}`);
    await screen.findByTestId('wiki-page');
    expect(screen.queryByTestId('wiki-edit')).toBeNull();
    expect(screen.queryByTestId('wiki-new')).toBeNull();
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
    await expect(api.post('/wiki', { body: { team: 'Field', title: 'x' } })).rejects.toMatchObject({ status: 409 });
    unmount();
    renderPages();
    expect(await screen.findByTestId('wiki-off')).toBeInTheDocument();
    expect(screen.queryByTestId('wiki-new')).toBeNull();
  });
});
