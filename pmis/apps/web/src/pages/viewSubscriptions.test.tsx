import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

/** 1163 (FR-11): subscribe to a saved view for a daily or weekly digest; the web app posts the counts and the digest is written once per window. */
const makeView = async (name: string) => (await api.post<{ id: string }>('/saved-views', { body: { screen_key: 'register-issues', name, filters: {} } })).id;
type Sub = { view_id: string; frequency: string; due: boolean; last_count: number | null };
const subs = async () => (await api.get<{ items: Sub[] }>('/me/view-subscriptions')).items;

describe('View subscriptions (FR-11)', () => {
  it('subscribes and unsubscribes from the view toolbar', async () => {
    await signIn('pm');
    const id = await makeView('Digest toolbar');
    renderApp(<Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>, { route: '/registers/issues' });
    await userEvent.click(await screen.findByTestId(`views-tab-register-issues-${id}`));
    const sel = await screen.findByTestId('views-subscribe');
    await userEvent.selectOptions(sel, 'weekly');
    await waitFor(async () => expect((await subs()).find((s) => s.view_id === id)?.frequency).toBe('weekly'));
    await userEvent.selectOptions(sel, '');
    await waitFor(async () => expect((await subs()).some((s) => s.view_id === id)).toBe(false));
  }, 30_000);

  it('writes a digest only when due, with the change since the last one', async () => {
    await signIn('pm');
    const id = await makeView('Digest due');
    await api.put(`/saved-views/${id}/subscription`, { body: { frequency: 'daily' } });
    expect((await subs()).find((s) => s.view_id === id)?.due).toBe(true);
    expect((await api.post<{ written: number }>('/me/view-subscriptions/digest', { body: { items: [{ view_id: id, count: 5 }] } })).written).toBe(1);
    expect((await api.post<{ written: number }>('/me/view-subscriptions/digest', { body: { items: [{ view_id: id, count: 7 }] } })).written).toBe(0);
    const s = (await subs()).find((x) => x.view_id === id);
    expect(s?.due).toBe(false);
    expect(s?.last_count).toBe(5);
  }, 30_000);

  it('rejects a frequency that is not daily or weekly', async () => {
    await signIn('pm');
    const id = await makeView('Digest bad');
    await expect(api.put(`/saved-views/${id}/subscription`, { body: { frequency: 'hourly' } })).rejects.toBeDefined();
  }, 30_000);

  it('has the same savedViews digest keys in English and Arabic', () => {
    const k = (d: Record<string, Record<string, unknown>>) => Object.keys(d.savedViews).filter((x) => x.startsWith('digest')).sort();
    expect(k(ar as never)).toEqual(k(en as never));
    expect(k(en as never).length).toBe(7);
  });
});
