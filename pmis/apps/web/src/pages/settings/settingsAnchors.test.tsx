import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > anchors: a #anchor in the URL scrolls to the element that carries it (Settings.tsx useSettingsHashScroll). */
const settings = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Settings > anchors', () => {
  afterEach(() => {
    delete (window.HTMLElement.prototype as unknown as Record<string, unknown>).scrollIntoView;
  });

  it('a #settings-index-<tab> hash scrolls to that index card', async () => {
    await signIn('pm');
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    settings('/admin/settings/all#settings-index-screens');
    const card = await screen.findByTestId('settings-index-screens');
    expect(card).toHaveAttribute('id', 'settings-index-screens');
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(scroll.mock.calls[0]?.[0]).toMatchObject({ block: 'start' });
  });

  it('an unknown hash scrolls nowhere and the page still renders', async () => {
    await signIn('pm');
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    settings('/admin/settings/all#settings-index-nope');
    await screen.findByTestId('settings-index');
    expect(scroll).not.toHaveBeenCalled();
  });

  it('no hash scrolls nowhere', async () => {
    await signIn('pm');
    const scroll = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    settings('/admin/settings/all');
    await screen.findByTestId('settings-index');
    expect(scroll).not.toHaveBeenCalled();
  });
});
