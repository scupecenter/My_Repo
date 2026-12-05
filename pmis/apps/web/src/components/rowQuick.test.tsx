import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { renderApp, signIn } from '@/test/utils';
import { RowQuick } from './RowHoverBar';

const on = async (v: { hover_actions: boolean; add_key: boolean }) => {
  const cur = await api.get<UiFeaturesSetting>('/settings/ui-features');
  await api.post('/__mock/step-up');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { row_quick: v }, reason: 'test' } });
};

function List({ onEdit, onNew, add }: { onEdit: () => void; onNew: () => void; add?: boolean }) {
  return (
    <div>
      <RowQuick />
      <button type="button" data-testid="x-new" onClick={onNew}>New</button>
      <ul><li data-ctx tabIndex={0} data-testid="row"><button type="button" data-ctx-action="edit" onClick={onEdit}>edit</button></li><li data-ctx data-testid="plain">no actions</li></ul>
      {add && <div data-row-add><input data-testid="add-input" /></div>}
    </div>
  );
}

describe('row quick actions (LI-7)', () => {
  beforeEach(() => { window.matchMedia = ((q: string) => ({ matches: q.includes('hover'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as never; });
  afterEach(() => { vi.restoreAllMocks(); });

  it('shows nothing while the settings are off', async () => {
    await signIn('pm');
    renderApp(<List onEdit={vi.fn()} onNew={vi.fn()} />);
    fireEvent.mouseOver(screen.getByTestId('row'));
    expect(screen.queryByTestId('row-hover-bar')).toBeNull();
    await userEvent.setup().keyboard('c');
  });

  it('shows the controls the row already has when the pointer rests on it, and runs them', async () => {
    await signIn('pm');
    await on({ hover_actions: true, add_key: false });
    const edit = vi.fn();
    renderApp(<List onEdit={edit} onNew={vi.fn()} />);
    await waitFor(() => { fireEvent.mouseOver(screen.getByTestId('row')); expect(screen.getByTestId('row-hover-bar')).toBeInTheDocument(); });
    expect(screen.queryByTestId('row-hover-assign')).toBeNull();
    fireEvent.click(screen.getByTestId('row-hover-edit'));
    expect(edit).toHaveBeenCalled();
    fireEvent.mouseOver(screen.getByTestId('plain'));
    expect(screen.queryByTestId('row-hover-bar')).toBeNull();
  });

  it('key C focuses the inline add row, or presses New when there is none', async () => {
    await signIn('pm');
    await on({ hover_actions: false, add_key: true });
    const nw = vi.fn();
    const u = userEvent.setup();
    const { unmount } = renderApp(<List onEdit={vi.fn()} onNew={nw} />);
    await waitFor(async () => { await u.keyboard('c'); expect(nw).toHaveBeenCalled(); });
    unmount();
    renderApp(<List onEdit={vi.fn()} onNew={nw} add />);
    await waitFor(async () => { await u.keyboard('c'); expect(screen.getByTestId('add-input')).toHaveFocus(); });
  });
});
