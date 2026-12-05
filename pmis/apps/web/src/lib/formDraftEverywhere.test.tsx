import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadDraft } from './formDraft';
import { DrawerFrame, useReportDirty } from '@/components/DrawerFrame';
import { UnsavedGuard } from './unsavedGuard';
import { renderApp } from '@/test/utils';

beforeEach(() => localStorage.clear());

const PAGE = `page.settings.${window.location.pathname}`;

function Page() {
  const [v, setV] = useState('');
  return (
    <div id="main-content">
      <UnsavedGuard scope="settings" dirty={!!v} label="Page" onSave={() => true} />
      <input data-testid="pg-name" value={v} onChange={(e) => setV(e.target.value)} />
    </div>
  );
}

function Body() {
  const [v, setV] = useState('');
  useReportDirty(!!v);
  return <input data-testid="dr-name" value={v} onChange={(e) => setV(e.target.value)} />;
}
function Drawer() {
  return <DrawerFrame name="t" open onClose={() => undefined} testid="dr" nav={{ ids: ['a'], current: 'a', onGo: () => undefined }}><Body /></DrawerFrame>;
}

describe('E6 drafts on pages and drawers', () => {
  it('a Settings page keeps what was typed and offers it back after a reload', async () => {
    const u = userEvent.setup();
    const first = renderApp(<Page />);
    await u.type(screen.getByTestId('pg-name'), 'abc');
    await waitFor(() => expect(loadDraft(PAGE)).toEqual({ 'pg-name': 'abc' }));
    first.unmount();
    renderApp(<Page />);
    await u.click(await screen.findByTestId('page-draft-restore'));
    expect(screen.getByTestId('pg-name')).toHaveValue('abc');
  });
  it('a page draft can be discarded', async () => {
    const u = userEvent.setup();
    localStorage.setItem(`gsdn.draft.${PAGE}`, JSON.stringify({ at: Date.now(), v: { 'pg-name': 'old' } }));
    renderApp(<Page />);
    await u.click(await screen.findByTestId('page-draft-discard'));
    expect(loadDraft(PAGE)).toBeNull();
    expect(screen.queryByTestId('page-draft')).toBeNull();
  });
  it('a drawer keeps what was typed per record and offers it back', async () => {
    const u = userEvent.setup();
    const first = renderApp(<Drawer />);
    await u.type(await screen.findByTestId('dr-name'), 'xyz');
    await waitFor(() => expect(loadDraft('drawer.dr.a')).toEqual({ 'dr-name': 'xyz' }));
    first.unmount();
    renderApp(<Drawer />);
    await u.click(await screen.findByTestId('dr-draft-restore'));
    expect(screen.getByTestId('dr-name')).toHaveValue('xyz');
  });
  it('nothing is offered when no draft exists', async () => {
    renderApp(<Drawer />);
    await screen.findByTestId('dr-name');
    expect(screen.queryByTestId('dr-draft')).toBeNull();
  });
});
