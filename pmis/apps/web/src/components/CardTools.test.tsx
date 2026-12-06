import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { CardToolsHost, printCard } from './CardTools';
import { legacyNotes, CARD_NOTES_KEY } from '@/lib/cardNotes';

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe('Dashboard card tools', () => {
  it('reads the legacy browser notes of one user, trimmed, and ignores empty or other users', () => {
    localStorage.setItem(CARD_NOTES_KEY, JSON.stringify({ u1: { 'dash-kpi-sites': { text: '  check with PMO  ', at: '2026-11-01T10:00:00Z' }, 'dash-x': { text: '  ', at: 'x' } }, u2: { 'dash-y': { text: 'other', at: 'x' } } }));
    expect(legacyNotes('u1')).toEqual({ 'dash-kpi-sites': { text: 'check with PMO', at: '2026-11-01T10:00:00Z' } });
    expect(legacyNotes('nobody')).toEqual({});
    localStorage.setItem(CARD_NOTES_KEY, 'not json');
    expect(legacyNotes('u1')).toEqual({});
  });
  it('printing marks only that card, adds its note, and cleans up after the dialog', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const c = document.createElement('section'); document.body.appendChild(c);
    printCard(c, 'seen on 29 Nov');
    expect(print).toHaveBeenCalled();
    expect(c).toHaveAttribute('data-print-card'); expect(c.querySelector('[data-print-note]')?.textContent).toBe('seen on 29 Nov');
    window.dispatchEvent(new Event('afterprint'));
    expect(c).not.toHaveAttribute('data-print-card'); expect(c.querySelector('[data-print-note]')).toBeNull();
    expect(document.documentElement).not.toHaveAttribute('data-printing-card');
  });
  it('shows the tools on a hovered card, saves a note on the server and prints with it', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const store: Record<string, { text: string; at: string }> = {};
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input); const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      calls.push(`${method} ${url}`);
      if (method === 'PUT') { const text = JSON.parse(String(init?.body)).text; store['dash-kpi-sites'] = { text, at: '2026-11-30T10:00:00Z' }; return Response.json({ card: 'dash-kpi-sites', text, at: '2026-11-30T10:00:00Z' }); }
      return Response.json({ notes: store });
    });
    document.body.innerHTML = '<div data-testid="page-dashboard"><section class="card" data-testid="dash-kpi-sites"><span id="in">x</span></section></div>';
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><CardToolsHost userId="u1" /></QueryClientProvider>, { container: document.body.appendChild(document.createElement('div')) });
    fireEvent.pointerOver(document.getElementById('in')!);
    expect(screen.getByTestId('card-tools')).toHaveAttribute('data-card', 'dash-kpi-sites');
    fireEvent.click(screen.getByTestId('card-note-btn'));
    fireEvent.change(screen.getByTestId('card-note-text'), { target: { value: 'ask Ops' } });
    fireEvent.click(screen.getByTestId('card-note-save'));
    await waitFor(() => expect(calls.some((c) => c.startsWith('PUT') && c.includes('/me/dashboard-card-notes/dash-kpi-sites'))).toBe(true));
    await waitFor(() => expect(qc.getQueryData(['my-dashboard-card-notes'])).toEqual({ 'dash-kpi-sites': { text: 'ask Ops', at: '2026-11-30T10:00:00Z' } }));
    fireEvent.click(screen.getByTestId('card-pdf-btn'));
    expect(print).toHaveBeenCalled();
    expect(document.querySelector('[data-print-note]')?.textContent).toBe('ask Ops');
  });
  it('moves the old browser notes to the server once, without a second call', async () => {
    localStorage.setItem(CARD_NOTES_KEY, JSON.stringify({ u1: { 'dash-kpi-sites': { text: 'old note', at: '2026-11-01T10:00:00Z' } } }));
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input); const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      calls.push(`${method} ${url}`);
      if (method === 'POST') return Response.json({ imported: 1, skipped: 0, notes: { 'dash-kpi-sites': { text: 'old note', at: '2026-11-01T10:00:00Z' } } });
      return Response.json({ notes: {} });
    });
    document.body.innerHTML = '<div data-testid="page-dashboard"></div>';
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CardToolsHost userId="u1" /></QueryClientProvider>, { container: document.body.appendChild(document.createElement('div')) });
    await waitFor(() => expect(calls.filter((c) => c.startsWith('POST') && c.includes('/me/dashboard-card-notes/import')).length).toBe(1));
  });
});
