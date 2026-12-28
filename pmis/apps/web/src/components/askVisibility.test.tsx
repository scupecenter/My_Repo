import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { AskButton, AskContextBar, AskNavEntry, askContextFor, askSurfaceFor } from './AskPanel';
import { CommandPalette } from './CommandPalette';
import { Shell } from './Shell';
import { Ask } from '@/pages/Ask';

/**
 * Ask visibility acceptance (9939 + 9940, QAL; Master 8447-8653): ONE Ask
 * entry, panel and shortcut, clearly present on every suitable surface
 * without covering work — fixed header entry + contextual panel on wide
 * screens (never a floating button), one restricted navigation entry +
 * bottom sheet on mobile/Connect/field, contextual bar on Connect/reports/
 * records/tables/centres, command-palette Ask action.
 * ask.features.experience.visibility (show/position/size/shortcut/excluded
 * surfaces) governs all of them. Off or hidden = no entry anywhere; hiding
 * one surface hides only that surface.
 */
const EXP = {
  header: true, command_palette: true, contextual: true, connect: true, reports: true,
  records: true, tables: true, centres: true, mobile_entry: true, quick_actions: true, feedback: true,
  visibility: { show: true, position: 'header_end', size: 'md', shortcut: 'ctrl+shift+k', excluded_surfaces: [] as string[] },
};
/** The full shell at /ask: side-menu entry, command palette and the page itself in one render. */
const renderShellAsk = () => renderApp(
  <Routes><Route element={<Shell />}><Route path="/ask" element={<Ask />} /></Route></Routes>,
  { route: '/ask' },
);
/** No Ask anywhere in the shell: no side-menu entry, no header entry, no palette Ask, no page experience. */
const expectNoAskInShell = async () => {
  const u = userEvent.setup();
  await screen.findByTestId('nav-my_work'); // the shell and its menu have loaded
  expect(await screen.findByTestId('page-ask-off')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByTestId('nav-ask')).toBeNull());
  expect(screen.queryByTestId('topbar-ask')).toBeNull();
  expect(screen.queryByTestId('ask-input')).toBeNull();
  await u.click(await screen.findByTestId('topbar-search'));
  await u.type(await screen.findByTestId('palette-input'), 'ask');
  await waitFor(() => expect(screen.queryByTestId('palette-ask')).toBeNull());
};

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
    expect(askSurfaceFor('/field/today')).toBe('field');
    expect(askSurfaceFor('/admin/settings/ai')).toBe('settings');
    expect(askSurfaceFor('/sites/new')).toBe('forms');
    expect(askSurfaceFor('/map')).toBe('maps');
  });

  it('assistant context carries Dashboard, project and register scope (item 19)', () => {
    expect(askContextFor('/dashboard', '?region=north&token=secret')).toEqual(
      { surface: 'dashboard', screen: '/dashboard', filters: { region: 'north' } });
    const pid = '123e4567-e89b-12d3-a456-426614174000';
    expect(askContextFor(`/projects/${pid}`)).toEqual(
      { surface: 'project', screen: `/projects/${pid}`, project_id: pid });
    expect(askContextFor(`/pmo/projects/${pid}`)).toMatchObject({ surface: 'project', project_id: pid });
    expect(askContextFor('/projects/not-a-uuid')).toEqual(
      { surface: 'project', screen: '/projects/not-a-uuid', entity: { kind: 'project', id: 'not-a-uuid' } });
    expect(askContextFor('/registers/issues', '?status=open')).toEqual(
      { surface: 'register', screen: '/registers/issues', filters: { status: 'open', register_key: 'issues' } });
    expect(askContextFor('/registers/issues/records/abc')).toMatchObject(
      { surface: 'register', filters: { register_key: 'issues' }, entity: { kind: 'register-record', id: 'abc' } });
  });

  it('off by default: no header entry, no navigation entry, no contextual bar, no floating entry', async () => {
    await signIn('pm');
    await setAsk({ enabled: false, experience: EXP });
    renderApp(<><AskButton slot="header_start" /><AskButton slot="header_end" /><AskNavEntry variant="tabbar" /><AskContextBar /></>, { route: '/reports' });
    await waitFor(() => expect(screen.queryByTestId('topbar-ask')).toBeNull());
    expect(screen.queryByTestId('ask-tabbar-entry')).toBeNull();
    expect(screen.queryByTestId('ask-fab')).toBeNull();
    expect(screen.queryByTestId('ask-contextual')).toBeNull();
  }, 30_000);

  it('on: exactly one labelled header entry (configured position) + one navigation entry, no floating entry; panel opens and closes with Escape', async () => {
    await signIn('pm');
    await setAsk({ enabled: true, experience: EXP });
    const u = userEvent.setup();
    renderApp(<><AskButton slot="header_start" /><AskButton slot="header_end" /><AskNavEntry variant="tabbar" /></>, { route: '/dashboard' });
    const header = await screen.findByTestId('topbar-ask');
    expect(screen.getAllByTestId('topbar-ask')).toHaveLength(1);
    expect(header).toHaveAttribute('data-position', 'header_end');
    expect(header).toHaveAccessibleName(/ask|اسأل/i);
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(await screen.findByTestId('ask-tabbar-entry')).toHaveAccessibleName(/ask|اسأل/i);
    expect(screen.queryByTestId('ask-fab')).toBeNull(); // never a floating button
    await u.click(header);
    expect(await screen.findByTestId('ask-panel')).toHaveAttribute('role', 'dialog');
    expect(screen.getAllByTestId('ask-panel')).toHaveLength(1); // one panel only
    expect(header).toHaveAttribute('aria-expanded', 'true');
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('ask-panel')).toBeNull());
  }, 30_000);

  it('visibility show=false hides the header, navigation and contextual entries and the shortcut', async () => {
    await signIn('pm');
    await setAsk({ enabled: true, experience: { ...EXP, visibility: { ...EXP.visibility, show: false } } });
    renderApp(<><AskButton slot="header_start" /><AskButton slot="header_end" /><AskNavEntry variant="tabbar" /><AskContextBar /></>, { route: '/reports' });
    await waitFor(() => expect(screen.queryByTestId('topbar-ask')).toBeNull());
    expect(screen.queryByTestId('ask-tabbar-entry')).toBeNull();
    expect(screen.queryByTestId('ask-contextual')).toBeNull();
    fireEvent.keyDown(window, { key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true });
    expect(screen.queryByTestId('ask-panel')).toBeNull();
    await setAsk({ enabled: true, experience: EXP });
  }, 30_000);

  it('an excluded surface hides the one entry there; position, size and shortcut come from visibility', async () => {
    await signIn('pm');
    await setAsk({ enabled: true, experience: { ...EXP, visibility: { show: true, position: 'header_start', size: 'lg', shortcut: 'ctrl+.', excluded_surfaces: ['reports'] } } });
    const { unmount } = renderApp(<><AskButton slot="header_start" /><AskButton slot="header_end" /><AskContextBar /></>, { route: '/reports' });
    await waitFor(() => expect(screen.queryByTestId('topbar-ask')).toBeNull());
    expect(screen.queryByTestId('ask-contextual')).toBeNull();
    unmount();
    renderApp(<><AskButton slot="header_start" /><AskButton slot="header_end" /></>, { route: '/sites' });
    const header = await screen.findByTestId('topbar-ask');
    expect(screen.getAllByTestId('topbar-ask')).toHaveLength(1);
    expect(header).toHaveAttribute('data-position', 'header_start');
    fireEvent.keyDown(window, { key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true });
    expect(screen.queryByTestId('ask-panel')).toBeNull(); // the old shortcut no longer opens it
    fireEvent.keyDown(window, { key: '.', ctrlKey: true });
    expect(await screen.findByTestId('ask-panel')).toHaveAttribute('data-size', 'lg');
    await setAsk({ enabled: true, experience: EXP });
  }, 30_000);

  it('contextual bar is present in flow on a reports screen and opens Ask with context', async () => {
    await signIn('pm');
    await setAsk({ enabled: true, experience: EXP });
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
    await setAsk({ enabled: true, experience: { ...EXP, reports: false } });
    renderApp(<><AskButton /><AskContextBar /></>, { route: '/reports' });
    expect(await screen.findByTestId('topbar-ask')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('ask-contextual')).toBeNull());
    await setAsk({ enabled: true, experience: EXP });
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

  it('on: the side-menu Ask entry and the /ask page experience are present (no feature lost)', async () => {
    await signIn('pm');
    await setAsk({ enabled: true, experience: EXP });
    renderShellAsk();
    expect(await screen.findByTestId('nav-ask')).toBeInTheDocument();
    expect(await screen.findByTestId('ask-input')).toBeInTheDocument();
    await setAsk({ enabled: false, experience: EXP });
  }, 30_000);

  it('visibility show=false hides the side-menu entry, the palette Ask and the /ask page', async () => {
    await signIn('pm');
    await setAsk({ enabled: true, experience: { ...EXP, visibility: { ...EXP.visibility, show: false } } });
    renderShellAsk();
    await expectNoAskInShell();
    await setAsk({ enabled: false, experience: EXP });
  }, 30_000);

  it('an excluded surface (centres, the /ask surface) hides the side-menu entry, the palette Ask and the /ask page', async () => {
    await signIn('pm');
    await setAsk({ enabled: true, experience: { ...EXP, visibility: { ...EXP.visibility, excluded_surfaces: ['centres'] } } });
    renderShellAsk();
    await expectNoAskInShell();
    await setAsk({ enabled: false, experience: EXP });
  }, 30_000);

  it('without the ai view permission/membership scope there is no side-menu entry, palette Ask or /ask page', async () => {
    await signIn('pm');
    await setAsk({ enabled: true, experience: EXP });
    await signIn('engineer'); // no `ai` view grant and no Ask membership scope
    renderShellAsk();
    await expectNoAskInShell();
    await signIn('pm');
    await setAsk({ enabled: false, experience: EXP });
  }, 30_000);
});
