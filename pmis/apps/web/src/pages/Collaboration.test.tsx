import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Collaboration, fmtMs, parseMs } from './Collaboration';
import { SettingsRoutes } from './settings/Settings';

const REASON = 'Collaboration for the field teams';

/** Collaboration lane (8060): mind map with If-Match versions, video comments (time, pin, reply, resolve), and the Settings switches. */
describe('Collaboration', () => {
  it('reads and writes times in the video as m:ss', () => {
    expect(parseMs('1:05')).toBe(65000);
    expect(parseMs('90')).toBe(90000);
    expect(parseMs('x')).toBeNull();
    expect(fmtMs(65000)).toBe('1:05');
  });

  it('creates a mind map with a reason and saves a change with the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Collaboration />);
    await u.click(await screen.findByTestId('mm-new'));
    await u.type(screen.getByTestId('mm-title'), 'Plan');
    await u.click(screen.getByTestId('mm-add-n1'));
    await u.click(screen.getByTestId('mm-save'));
    await u.type(await screen.findByTestId('mm-dialog-reason'), REASON);
    await u.click(screen.getByTestId('mm-dialog-submit'));
    const v1 = await screen.findByTestId('mm-version');
    expect(v1).toHaveTextContent('1');
    const made = (await api.get<{ items: { document: { nodes: unknown[]; edges: unknown[] } }[] }>('/collaboration/canvas')).items[0];
    expect(made.document.nodes).toHaveLength(2);
    expect(made.document.edges).toHaveLength(1);
    await u.type(screen.getByTestId('mm-title'), ' B');
    await u.click(screen.getByTestId('mm-save'));
    await u.type(await screen.findByTestId('mm-dialog-reason'), REASON);
    await u.click(screen.getByTestId('mm-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('mm-version')).toHaveTextContent('2'));
  });

  it('posts a pinned comment, replies and resolves it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Collaboration />);
    await u.click(await screen.findByTestId('collab-tab-video'));
    await u.type(screen.getByTestId('vc-ref'), 'clip-1');
    await screen.findByTestId('vc-empty');
    await u.clear(screen.getByTestId('vc-time'));
    await u.type(screen.getByTestId('vc-time'), '1:05');
    await u.type(screen.getByTestId('vc-body'), 'check this');
    await u.click(screen.getByTestId('vc-send'));
    const list = await api.get<{ items: { id: string; timestamp_ms: number }[] }>('/collaboration/video-comments', { query: { media_ref: 'clip-1' } });
    expect(list.items[0].timestamp_ms).toBe(65000);
    const id = list.items[0].id;
    await u.click(await screen.findByTestId(`vc-reply-btn-${id}`));
    await u.type(screen.getByTestId('vc-body'), 'done');
    await u.click(screen.getByTestId('vc-send'));
    await screen.findByText('done');
    await u.click(screen.getByTestId(`vc-resolve-${id}`));
    await u.type(await screen.findByTestId('vc-dialog-reason'), REASON);
    await u.click(screen.getByTestId('vc-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ items: { resolved: boolean }[] }>('/collaboration/video-comments', { query: { media_ref: 'clip-1' } })).items[0].resolved).toBe(true));
  });

  it('the Settings switch hides the mind maps tab', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    const { unmount } = renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/collaboration' });
    await screen.findByTestId('page-collab-settings');
    expect(screen.getByTestId('collab-sw-calls')).not.toBeChecked();
    await u.click(screen.getByTestId('collab-sw-canvas'));
    await u.type(await screen.findByTestId('collab-sw-dialog-reason'), REASON);
    await u.click(screen.getByTestId('collab-sw-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ items: { key: string; enabled: boolean }[] }>('/collaboration/settings')).items.find((i) => i.key === 'canvas')?.enabled).toBe(false));
    unmount();
    renderApp(<Collaboration />);
    await screen.findByTestId('collab-tab-video');
    expect(screen.queryByTestId('collab-tab-maps')).toBeNull();
  });
});
