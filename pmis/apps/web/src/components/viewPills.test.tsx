import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { SavedViews } from '@/components/SavedViews';
import { renderApp, signIn, pickSelect } from '@/test/utils';

type F = { q: string };
const props = { screen: 'pill-test', value: { q: '' }, empty: { q: '' }, onApply: vi.fn() };

/** N-079: saved-view tabs as pills; each person can move the selected tab earlier or later (kept on the device). */
describe('Saved-view pills', () => {
  beforeEach(() => localStorage.clear());
  it('moves the selected tab later and remembers the order', async () => {
    await signIn('pm');
    const a = await api.post<{ id: string }>('/saved-views', { body: { screen_key: 'pill-test', name: 'Alpha', filters: {} } });
    const b = await api.post<{ id: string }>('/saved-views', { body: { screen_key: 'pill-test', name: 'Beta', filters: {} } });
    renderApp(<SavedViews<F> {...props} />);
    const u = userEvent.setup();
    const order = () => screen.getAllByRole('tab').map((x) => x.textContent);
    await screen.findByTestId(`views-tab-pill-test-${a.id}`);
    expect(screen.queryByTestId('views-pill-later')).toBeNull();
    await u.click(screen.getByTestId(`views-tab-pill-test-${a.id}`));
    expect(screen.getByTestId(`views-tab-pill-test-${a.id}`).className).toContain('rounded-full');
    const before = order();
    await u.click(await screen.findByTestId('views-pill-later'));
    await waitFor(() => expect(order()).not.toEqual(before));
    const after = order();
    expect(after[0]).toBe(before[0]);
    expect(after.indexOf('Alpha')).toBe(before.indexOf('Alpha') + 1);
    expect(JSON.parse(localStorage.getItem('pmis.viewpills.pill-test') ?? '[]')).toContain(b.id);
  });

  it('keeps the order of views outside the shown folder when reordering inside it', async () => {
    await signIn('pm');
    const screenKey = 'pill-folder-test';
    const mk = (name: string, folder?: string) => api.post<{ id: string }>('/saved-views', { body: { screen_key: screenKey, name, filters: folder ? { _folder: folder } : {} } });
    const alpha = await mk('FolderAlpha', 'F1');
    const beta = await mk('FolderBeta', 'F1');
    const gamma = await mk('OutsideGamma');
    const delta = await mk('OutsideDelta');
    // saved order interleaves shown and unshown views; reordering inside F1 must not move or drop the outside ones
    localStorage.setItem(`pmis.viewpills.${screenKey}`, JSON.stringify([gamma.id, alpha.id, delta.id, beta.id]));
    renderApp(<SavedViews<F> {...props} screen={screenKey} />);
    const u = userEvent.setup();
    await pickSelect(u, await screen.findByTestId('views-folder'), 'F1');
    await u.click(await screen.findByTestId(`views-tab-${screenKey}-${alpha.id}`));
    expect(screen.queryByTestId(`views-tab-${screenKey}-${gamma.id}`)).toBeNull();
    await u.click(await screen.findByTestId('views-pill-later'));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(`pmis.viewpills.${screenKey}`) ?? '[]')).toEqual([gamma.id, beta.id, delta.id, alpha.id]));
    const shown = screen.getAllByRole('tab').map((x) => x.textContent);
    expect(shown.indexOf('FolderBeta')).toBeLessThan(shown.indexOf('FolderAlpha'));
  });
});
