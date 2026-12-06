import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { MigrationChoice } from './MigrationChoice';
import { migrationMarker, openMigrationChoice } from '@/lib/migrationChoice';
import { recentLegacyKey } from '@/lib/recentFilters';
import { TOGGLE_LEGACY } from '@/lib/toggles';
import type { RecRef } from '@/lib/recordMemory';

const ref: RecRef = { kind: 'site', id: 's1', code: 'S-1', name: 'Site One', path: '/sites/s1' };
type Call = { method: string; url: string; body?: Record<string, unknown> };
let calls: Call[];

const renderChoice = (userId = 'a') => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MigrationChoice userId={userId} /></QueryClientProvider>);
};

const mockApi = (opts: { profile?: Record<string, unknown>; failImport?: boolean } = {}) => {
  const profile = opts.profile ?? { version: 3, ui_prefs: {} };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ method, url, body });
    if (url.includes('/me/memory/import')) {
      if (opts.failImport) return Response.json({ title: 'import failed' }, { status: 500 });
      return Response.json({ imported: 2, skipped: 0, data: body?.data ?? {} });
    }
    if (url.includes('/me/memory')) return Response.json({ data: {} });
    if (url.includes('/me/profile') && method === 'PATCH') return Response.json({ ...profile, version: (profile.version as number) + 1 });
    if (url.includes('/me/profile')) return Response.json(profile);
    return Response.json({});
  });
};

const seedLegacy = () => {
  localStorage.setItem('pmis.records.pins', JSON.stringify([ref]));
  localStorage.setItem(recentLegacyKey('sites'), JSON.stringify([{ q: 'old' }]));
  localStorage.setItem(TOGGLE_LEGACY.celebrate, JSON.stringify(false));
  localStorage.setItem(TOGGLE_LEGACY.swipe, JSON.stringify(false));
};

beforeEach(() => { calls = []; localStorage.clear(); });
afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe('MigrationChoice (UX-13 phase 6)', () => {
  it('offers the choice once and never touches the network or the legacy keys before the person answers', async () => {
    seedLegacy();
    mockApi();
    renderChoice();
    await screen.findByTestId('migration-choice');
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
    fireEvent.click(screen.getByTestId('migration-defer'));
    await waitFor(() => expect(screen.queryByTestId('migration-choice')).toBeNull());
    const m = migrationMarker('a');
    expect(m?.state).toBe('deferred');
    expect((m as { until: number }).until).toBeGreaterThan(Date.now());
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]); // no import on defer
    expect(localStorage.getItem('pmis.records.pins')).toContain('s1'); // nothing deleted, whatever the answer
  });

  it('a decline is per account: account a is left alone, account b on the same browser is still asked', async () => {
    seedLegacy();
    localStorage.setItem('pmis.ux13.migration.a', JSON.stringify({ state: 'declined', at: Date.now() }));
    mockApi();
    const first = renderChoice('a');
    await waitFor(() => expect(calls.some((c) => c.method === 'GET')).toBe(true));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.queryByTestId('migration-choice')).toBeNull();
    first.unmount();
    renderChoice('b');
    await screen.findByTestId('migration-choice');
  });

  it('imports only after the person confirms the data is theirs; the server copy wins and nothing is deleted', async () => {
    seedLegacy();
    mockApi({ profile: { version: 3, ui_prefs: { celebrate: 'on' } } }); // the server already holds celebrate
    renderChoice();
    await screen.findByTestId('migration-choice');
    fireEvent.click(screen.getByTestId('migration-import'));
    await waitFor(() => expect(screen.queryByTestId('migration-choice')).toBeNull());
    const post = calls.find((c) => c.method === 'POST' && c.url.includes('/me/memory/import'));
    expect(post?.body?.data).toMatchObject({ records: { pins: [ref] }, 'recent_filters.sites': [{ q: 'old' }] });
    const patch = calls.find((c) => c.method === 'PATCH' && c.url.includes('/me/profile'));
    expect(patch?.body).toEqual({ ui_prefs: { swipe: 'off' } }); // celebrate stayed with the server copy
    expect(migrationMarker('a')?.state).toBe('imported');
    expect(localStorage.getItem('pmis.records.pins')).toContain('s1'); // deletion stays deferred
    expect(localStorage.getItem(TOGGLE_LEGACY.swipe)).toBe('false');
  });

  it('a failed import shows the error and keeps the choice pending for a later load', async () => {
    seedLegacy();
    mockApi({ failImport: true });
    renderChoice();
    await screen.findByTestId('migration-choice');
    fireEvent.click(screen.getByTestId('migration-import'));
    await screen.findByTestId('migration-error');
    expect(migrationMarker('a')).toBeNull();
  });

  it('asks again once the defer window has ended', async () => {
    seedLegacy();
    localStorage.setItem('pmis.ux13.migration.a', JSON.stringify({ state: 'deferred', until: Date.now() - 1000 }));
    mockApi();
    renderChoice('a');
    await screen.findByTestId('migration-choice');
  });

  it('two accounts, one browser: after a confirms and signs out, b is asked fresh and the legacy keys stay untouched', async () => {
    seedLegacy();
    const before = localStorage.getItem('pmis.records.pins');
    mockApi();
    const first = renderChoice('a');
    await screen.findByTestId('migration-choice');
    fireEvent.click(screen.getByTestId('migration-import'));
    await waitFor(() => expect(screen.queryByTestId('migration-choice')).toBeNull());
    expect(migrationMarker('a')?.state).toBe('imported');
    first.unmount(); // a signs out
    renderChoice('b');
    await screen.findByTestId('migration-choice'); // b is asked on its own: a's answer never transfers
    expect(migrationMarker('b')).toBeNull();
    expect(localStorage.getItem('pmis.records.pins')).toBe(before); // deletion stays deferred, whatever was answered
  });

  it('stays quiet when this browser holds no legacy data', async () => {
    mockApi();
    renderChoice();
    await waitFor(() => expect(calls.some((c) => c.method === 'GET')).toBe(true));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.queryByTestId('migration-choice')).toBeNull();
    expect(migrationMarker('a')).toBeNull(); // nothing decided: no marker means no future nagging state
  });

  it('reopens manually from the profile even after a decline, while legacy data is still there', async () => {
    seedLegacy();
    localStorage.setItem('pmis.ux13.migration.a', JSON.stringify({ state: 'declined', at: Date.now() }));
    mockApi();
    renderChoice('a');
    await waitFor(() => expect(calls.some((c) => c.method === 'GET')).toBe(true));
    expect(screen.queryByTestId('migration-choice')).toBeNull();
    act(() => openMigrationChoice());
    await screen.findByTestId('migration-choice');
  });
});
