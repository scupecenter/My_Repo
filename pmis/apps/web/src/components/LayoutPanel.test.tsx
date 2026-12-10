import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import type { TableApi } from './TableKit';
import { LayoutPanel, type ViewOption } from './LayoutPanel';

const sw = { style: 'icons' as 'icons' | 'menu', max: 4 };
vi.mock('@/api/uiFeatures', async (orig) => {
  const m = await orig<typeof import('@/api/uiFeatures')>();
  return { ...m, useUiFeatures: () => ({ ...m.useUiFeatures(), layout_switch: { style: sw.style, max_inline: sw.max } }) };
});

const OPTIONS: ViewOption[] = ['list', 'wide', 'board'].map((id) => ({ id, label: id.toUpperCase(), hint: `${id} hint`, icon: <span />, testid: `opt-${id}` }));

function tableStub(): TableApi {
  return {
    prefs: { order: [], hidden: [], width: {} },
    display: { size: 'md', align: 'start', density: 'comfortable', wrap: false, zebra: true, groupbar: true, colors: true, card: 'md' },
    setDisplay: vi.fn(),
    setDensity: vi.fn(),
    setPinned: vi.fn(),
    resetDisplay: vi.fn(),
  } as unknown as TableApi;
}

function Host({ withTable = true, withOptions = true }: { withTable?: boolean; withOptions?: boolean }) {
  const [v, setV] = useState('list');
  const table = withTable ? tableStub() : undefined;
  return (
    <>
      <LayoutPanel testid="lp" views={{ value: v, options: OPTIONS, onChange: setV }}
        options={withOptions && v === 'board' ? <span data-testid="board-opts">board options</span> : undefined}
        table={v === 'board' ? undefined : table} />
      <output data-testid="picked">{v}</output>
    </>
  );
}

describe('LayoutPanel', () => {
  it('names the current view on the button and marks it in the panel', async () => {
    renderApp(<Host />);
    const btn = screen.getByTestId('lp');
    expect(btn).toHaveAttribute('aria-label', 'Layout: LIST');
    await userEvent.click(btn);
    expect(await screen.findByTestId('opt-list')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('opt-wide')).toHaveAttribute('aria-checked', 'false');
  });

  it('works from the keyboard: Enter opens on the current view, arrows move, Enter picks, Escape closes and returns the focus', async () => {
    const u = userEvent.setup();
    sw.style = 'menu';
    renderApp(<Host />);
    screen.getByTestId('lp').focus();
    await u.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByTestId('opt-list')).toHaveFocus());
    await u.keyboard('{ArrowDown}');
    expect(screen.getByTestId('opt-wide')).toHaveFocus();
    await u.keyboard('{End}');
    expect(screen.getByTestId('opt-board')).toHaveFocus();
    await u.keyboard('{ArrowDown}');
    expect(screen.getByTestId('opt-list')).toHaveFocus(); // wraps
    await u.keyboard('{ArrowUp}{Enter}');
    await waitFor(() => expect(screen.getByTestId('picked')).toHaveTextContent('board'));
    await waitFor(() => expect(screen.queryByTestId('lp-panel')).toBeNull());
    await u.click(screen.getByTestId('lp'));
    await screen.findByTestId('lp-panel');
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('lp-panel')).toBeNull());
    expect(screen.getByTestId('lp')).toHaveFocus();
  });

  it('shows the Display section only on a table view and the view options only on their view', async () => {
    const u = userEvent.setup();
    renderApp(<Host />);
    await u.click(screen.getByTestId('lp'));
    expect(await screen.findByTestId('lp-display')).toBeInTheDocument();
    expect(screen.queryByTestId('lp-options')).toBeNull();
    // switch to the board: its options come, the Display section goes
    await u.click(screen.getByTestId('opt-board'));
    await u.click(screen.getByTestId('lp'));
    expect(await screen.findByTestId('board-opts')).toBeInTheDocument();
    expect(screen.queryByTestId('lp-display')).toBeNull();
  });

  it('the Display controls call the table api and keep their test ids', async () => {
    const u = userEvent.setup();
    const table = tableStub();
    function Fixed() {
      const [v] = useState('list');
      return <LayoutPanel testid="lp" views={{ value: v, options: OPTIONS, onChange: () => undefined }} table={table} />;
    }
    renderApp(<Fixed />);
    await u.click(screen.getByTestId('lp'));
    await u.click(await screen.findByTestId('display-size-lg'));
    expect(table.setDisplay).toHaveBeenCalledWith({ size: 'lg' });
    await u.click(screen.getByTestId('display-density-compact'));
    expect(table.setDensity).toHaveBeenCalledWith('compact');
    await u.click(screen.getByTestId('display-pin'));
    expect(table.setPinned).toHaveBeenCalledWith(false);
    await u.click(screen.getByTestId('display-colors'));
    expect(table.setDisplay).toHaveBeenCalledWith({ colors: false });
    await u.click(screen.getByTestId('display-reset'));
    expect(table.resetDisplay).toHaveBeenCalled();
  });

  it('V6: the card-size radio sits in the options section and calls back', async () => {
    const u = userEvent.setup();
    const onChange = vi.fn();
    renderApp(<LayoutPanel testid="lp" views={{ value: 'board', options: OPTIONS, onChange: () => undefined }} cards={{ value: 'md', onChange }} />);
    await u.click(screen.getByTestId('lp'));
    expect(await screen.findByTestId('lp-options')).toBeInTheDocument();
    expect(screen.getByTestId('display-card-md')).toHaveAttribute('aria-checked', 'true');
    await u.click(screen.getByTestId('display-card-sm'));
    expect(onChange).toHaveBeenCalledWith('sm');
  });

  it('without views the button is just the Layout panel of the display options', async () => {
    renderApp(<LayoutPanel testid="lp" table={tableStub()} />);
    expect(screen.getByTestId('lp')).toHaveAttribute('aria-label', 'Layout');
    await userEvent.click(screen.getByTestId('lp'));
    expect(await screen.findByTestId('lp-display')).toBeInTheDocument();
    expect(screen.queryByTestId('lp-views')).toBeNull();
  });

  it('LI-8: with the icon style the modes are icon buttons beside the panel button, and one click picks', async () => {
    sw.style = 'icons'; sw.max = 4;
    renderApp(<Host />);
    expect(screen.getByTestId('lp-seg')).toBeInTheDocument();
    expect(screen.queryByTestId('lp-views')).toBeNull();
    expect(screen.getByTestId('opt-list')).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByTestId('opt-board'));
    await waitFor(() => expect(screen.getByTestId('picked')).toHaveTextContent('board'));
    expect(screen.getByTestId('opt-board')).toHaveAttribute('aria-checked', 'true');
  });

  it('LI-8: modes beyond the limit are listed in the panel under More views', async () => {
    sw.style = 'icons'; sw.max = 2;
    renderApp(<Host />);
    expect(screen.queryByTestId('opt-board')).toBeNull();
    await userEvent.click(screen.getByTestId('lp'));
    await userEvent.click(await screen.findByTestId('opt-board'));
    await waitFor(() => expect(screen.getByTestId('picked')).toHaveTextContent('board'));
    expect(screen.getByTestId('opt-list')).toBeInTheDocument();
  });

  it('LI-8: the menu style keeps the list inside the panel', async () => {
    sw.style = 'menu';
    renderApp(<Host />);
    expect(screen.queryByTestId('lp-views')).toBeNull();
    await userEvent.click(screen.getByTestId('lp'));
    expect(await screen.findByTestId('lp-views')).toBeInTheDocument();
  });
});
