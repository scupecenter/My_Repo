import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { AskButton, AskContextBar, askSurfaceFor } from './AskPanel';
import { CommandPalette } from './CommandPalette';

/**
 * Ask visibility acceptance (9939, QAL; Master 8447-8653, carrier #1986):
 * Ask is clearly present, understandable and quickly reachable on every
 * suitable surface without covering work — header button + anchored panel,
 * one mobile entry + bottom sheet, contextual bar on Connect/reports/
 * records/tables/centres, command-palette Ask action. Off = no entry;
 * hiding one surface hides only that surface.
 */
const setAsk = async (body: Record<string, unknown>) => {
  const cur = await api.get<{ version: number }>('/settings/ask-features');
  await api.put('/settings/ask-features', { version: cur.version, body: { reason: 'Visibility test', ...body } });
};

describe('Ask visibility on every surface (9939)', () => {
  it('surface derivation covers connect, reports, records, tables and centres', () => {
    expect(askSurfaceFor('/connect/threads')).toBe('connect');
    expect(askSurfaceFor('/reports/templates')).toBe('reports');
    expect(askSurfaceFor('/dashboard')).toBe('reports');
    expect(askSurfaceFor('/sites/abc-123')).toBe('records');
    expect(askSurfaceFor('/sites')).toBe('tables');
    expect(askSurfaceFor('/registers')).toBe('tables');
    expect(askSurfaceFor('/pmo')).toBe('centres');
  });

  it('off by default: no header entry, no mobile entry, no contextual bar', async () => {
    await signIn('pm');
    await setAsk({ enabled: false });
    renderApp(<><AskButton /><AskContextBar /></>, { route: '/reports' });
    await waitFor(() => expect(screen.queryByTestId('topbar-ask')).toBeNull());
    expect(screen.queryByTestId('ask-fab')).toBeNull();
    expect(screen.queryByTestId('ask-contextual')).toBeNull();
  }, 30_000);

  it('on: labelled header + one mobile entry, panel opens with aria-expanded and closes with Escape', async () => {
    await signIn('pm');
    await setAsk({ enabled: true });
    const u = userEvent.setup();
    renderApp(<AskButton />, { route: '/dashboard' });
    const header = await screen.findByTestId('topbar-ask');
    expect(header).toHaveAccessibleName(/ask|اسأل/i);
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(await screen.findByTestId('ask-fab')).toHaveAccessibleName(/ask|اسأل/i);
    await u.click(header);
    expect(await screen.findByTestId('ask-panel')).toHaveAttribute('role', 'dialog');
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByTestId('ask-fab')).toBeNull(); // never two entries over the open sheet
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('ask-panel')).toBeNull());
  }, 30_000);

  it('contextual bar is present in flow on a reports screen and opens Ask with context', async () => {
    await signIn('pm');
    await setAsk({ enabled: true });
    const u = userEvent.setup();
    renderApp(
      <Routes><Route path="/reports" element={<><AskButton /><AskContextBar /><p>Report work</p></>} /></Routes>,
      { route: '/reports' },
    );
    const bar = await screen.findByTestId('ask-contextual');
    expect(bar).toHaveAccessibleName(/ask|اسأل/i);
    expect(screen.getByText('Report work')).toBeInTheDocument(); // work is not covered
    await u.click(bar);
    expect(await screen.findByTestId('ask-panel')).toBeInTheDocument();
    expect(await screen.findByTestId('ask-context-surface')).toBeInTheDocument();
  }, 30_000);

  it('hiding the reports surface hides only that surface', async () => {
    await signIn('pm');
    await setAsk({ enabled: true, experience: { header: true, command_palette: true, contextual: true, connect: true, reports: false, records: true, tables: true, centres: true, mobile_entry: true, quick_actions: true, feedback: true } });
    renderApp(<><AskButton /><AskContextBar /></>, { route: '/reports' });
    expect(await screen.findByTestId('topbar-ask')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('ask-contextual')).toBeNull());
    await setAsk({ enabled: true, experience: { header: true, command_palette: true, contextual: true, connect: true, reports: true, records: true, tables: true, centres: true, mobile_entry: true, quick_actions: true, feedback: true } });
  }, 30_000);

  it('command palette offers a clear Ask action for the typed question', async () => {
    await signIn('pm');
    await setAsk({ enabled: true });
    const u = userEvent.setup();
    renderApp(<CommandPalette open onOpenChange={() => undefined} items={[]} />, { route: '/dashboard' });
    await u.type(await screen.findByTestId('palette-input'), 'how many sites');
    const opt = await screen.findByTestId('palette-ask');
    expect(opt).toHaveTextContent(/how many sites/);
  }, 30_000);

  it('clarification options render instead of a guessed answer', async () => {
    await signIn('pm');
    await setAsk({ enabled: true });
    const u = userEvent.setup();
    renderApp(<AskButton />, { route: '/dashboard' });
    await u.click(await screen.findByTestId('topbar-ask'));
    await u.type(await screen.findByTestId('ask-input'), 'how many?');
    await u.click(screen.getByTestId('ask-send'));
    expect(await screen.findByTestId('ask-clarification')).toBeInTheDocument();
    expect(screen.getByTestId('ask-clarify-sites')).toBeInTheDocument();
    await setAsk({ enabled: false });
  }, 30_000);
});
