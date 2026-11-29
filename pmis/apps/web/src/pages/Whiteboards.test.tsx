import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';
import { Whiteboards } from './Whiteboards';

const note = (t: string) => screen.findByRole('button', { name: new RegExp(`^${t}\\.`) });
const renderWb = (route = '/library/whiteboards') => renderApp(<Routes><Route path="/library/whiteboards" element={<Whiteboards />} /><Route path="/library/whiteboards/:id" element={<Whiteboards />} /></Routes>, { route });

/** Whiteboards (N-096, 0835): sticky notes on a canvas with mind-map branches. A writer creates, adds, branches, moves and hides; the settings switch stops writing. */
describe('Whiteboards', () => {
  it('a writer creates a board, adds a note, branches from it, moves it with the keyboard and hides it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const { unmount } = renderWb();
    await u.type(await screen.findByTestId('wb-new-title'), 'Rollout plan');
    await u.click(screen.getByTestId('wb-new'));
    expect(await screen.findByTestId('wb-board-title')).toHaveTextContent('Rollout plan');
    await u.type(screen.getByTestId('wb-note-text'), 'Phase 1');
    await u.click(screen.getByTestId('wb-add'));
    const first = await note('Phase 1');
    await u.type(screen.getByTestId('wb-note-text'), 'Survey');
    await u.click(screen.getByTestId('wb-branch'));
    expect(await note('Survey')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-testid^="wb-link-"]')).toHaveLength(1);
    first.focus();
    const x = Number(first.getAttribute('data-x'));
    await u.keyboard('{ArrowRight}');
    await waitFor(() => expect(Number((screen.getByRole('button', { name: /^Phase 1\./ })).getAttribute('data-x'))).toBe(x + 10));
    await u.click(await note('Survey'));
    await u.click(await screen.findByTestId('wb-sel-hide'));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Survey\./ })).toBeNull());
    unmount();
  });

  it('refuses a stale note version, and a non-writer sees no writing controls', async () => {
    await signIn('pm');
    const b = await api.post<{ id: string }>('/whiteboards', { body: { title: 'B' } });
    const n = await api.post<{ id: string }>(`/whiteboards/${b.id}/notes`, { body: { body: 'a', color: 'yellow', x: 0, y: 0 } });
    await api.patch(`/whiteboard-notes/${n.id}`, { body: { body: 'b', color: 'yellow', x: 0, y: 0, version: 1 } });
    await expect(api.patch(`/whiteboard-notes/${n.id}`, { body: { body: 'c', color: 'yellow', x: 0, y: 0, version: 1 } })).rejects.toMatchObject({ status: 412 });
    await signIn('engineer');
    renderWb(`/library/whiteboards/${b.id}`);
    await screen.findByTestId('wb-board');
    expect(screen.queryByTestId('wb-add-form')).toBeNull();
    expect(screen.queryByTestId('wb-hide-board')).toBeNull();
  });

  it('the settings section switches writing off with a reason and a step-up', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    const { unmount } = renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/whiteboard' });
    await screen.findByTestId('page-wb-settings');
    await u.click(screen.getByTestId('wb-enabled'));
    await u.click(screen.getByTestId('wb-save'));
    await u.type(await screen.findByTestId('wb-dialog-reason'), 'Planning is paused');
    await u.click(screen.getByTestId('wb-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ enabled: boolean }>('/settings/whiteboard')).enabled).toBe(false));
    await expect(api.post('/whiteboards', { body: { title: 'x' } })).rejects.toMatchObject({ status: 409 });
    unmount();
    renderWb();
    expect(await screen.findByTestId('wb-off')).toBeInTheDocument();
    expect(screen.queryByTestId('wb-new')).toBeNull();
  });
});
