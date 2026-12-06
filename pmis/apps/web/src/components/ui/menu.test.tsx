import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { Menu, Tooltip } from '.';

const items = (fn: () => void) => [
  { id: 'a', label: 'First', testid: 'm-a', onSelect: fn },
  { id: 'b', label: 'Second', testid: 'm-b', disabled: true, onSelect: () => undefined },
  { id: 'c', label: 'Third', testid: 'm-c', danger: true, onSelect: () => undefined },
];

describe('Menu (DS-4 stage 3)', () => {
  it('opens on click, runs the chosen item after closing, and skips disabled items with the arrow keys', async () => {
    const u = userEvent.setup();
    const fn = vi.fn();
    render(<Menu testid="m" trigger={<button type="button">Open</button>} items={items(fn)} />);
    expect(screen.queryByTestId('m')).toBeNull();
    await u.click(screen.getByText('Open'));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getByTestId('m-b')).toBeDisabled();
    screen.getByTestId('m-a').focus();
    await u.keyboard('{ArrowDown}');
    expect(screen.getByTestId('m-c')).toHaveFocus();
    await u.keyboard('{ArrowDown}');
    expect(screen.getByTestId('m-a')).toHaveFocus();
    await u.keyboard('{End}');
    expect(screen.getByTestId('m-c')).toHaveFocus();
    await u.click(screen.getByTestId('m-a'));
    expect(fn).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('m')).toBeNull();
  });
  it("keeps a screen's panel metrics when it passes its own width", async () => {
    const u = userEvent.setup();
    render(<Menu testid="m2" width="min-w-48" sideOffset={4} trigger={<button type="button">Open</button>} items={[{ id: 'a', label: 'Only', onSelect: () => undefined }]} />);
    await u.click(screen.getByText('Open'));
    const panel = screen.getByTestId('m2');
    expect(panel.className).toContain('min-w-48');
    expect(panel.className).not.toContain('min-w-56');
  });
  it('closes on Escape', async () => {
    const u = userEvent.setup();
    render(<Menu testid="m" trigger={<button type="button">Open</button>} items={items(() => undefined)} />);
    await u.click(screen.getByText('Open'));
    await u.keyboard('{Escape}');
    expect(screen.queryByTestId('m')).toBeNull();
  });
});

describe('Menu links and grid (DS-4 stage 3)', () => {
  it('an item with `to` is a router link, closes the menu and runs onSelect', async () => {
    const u = userEvent.setup();
    const fn = vi.fn();
    render(<MemoryRouter><Menu testid="lk" trigger={<button type="button">Open</button>} items={[{ id: 'p', label: 'Page', to: '/somewhere', testid: 'lk-p', onSelect: fn }]} /></MemoryRouter>);
    await u.click(screen.getByText('Open'));
    const a = screen.getByTestId('lk-p');
    expect(a.tagName).toBe('A');
    expect(a).toHaveAttribute('href', '/somewhere');
    expect(a).toHaveAttribute('role', 'menuitem');
    await u.click(a);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('lk')).toBeNull();
  });
  it('the grid look filters the items by the search text and shows the none line', async () => {
    const u = userEvent.setup();
    render(<Menu testid="gr" dataMode="grid" grid={{ searchLabel: 'Find', none: 'Nothing', searchTestid: 'gr-q', noneTestid: 'gr-none' }} trigger={<button type="button">Open</button>}
      items={[{ id: 'a', label: 'Alpha', testid: 'gr-a', onSelect: () => undefined }, { id: 'b', label: 'Beta', testid: 'gr-b', onSelect: () => undefined }]} />);
    await u.click(screen.getByText('Open'));
    expect(screen.getByTestId('gr')).toHaveAttribute('data-mode', 'grid');
    await u.type(screen.getByTestId('gr-q'), 'bet');
    expect(screen.queryByTestId('gr-a')).toBeNull();
    expect(screen.getByTestId('gr-b')).toBeInTheDocument();
    await u.clear(screen.getByTestId('gr-q'));
    await u.type(screen.getByTestId('gr-q'), 'zzz');
    expect(screen.getByTestId('gr-none')).toHaveTextContent('Nothing');
  });
});

describe('Tooltip (DS-4 stage 3)', () => {
  it('renders only the child when the text is empty', () => {
    render(<Tooltip text=""><button type="button">Plain</button></Tooltip>);
    expect(screen.getByText('Plain')).toBeInTheDocument();
  });
});

describe('Menu text line and description', () => {
  it('shows a text line that the arrow keys skip, and points a disabled entry at it', async () => {
    const u = userEvent.setup();
    render(<Menu trigger={<button>open</button>} testid="m" items={[
      { id: 'a', label: 'A', testid: 'i-a' },
      { id: 'b', label: 'B', testid: 'i-b', disabled: true, describedBy: 'why' },
      { id: 'why', text: 'B is off', testid: 'i-why' },
    ]} />);
    await u.click(screen.getByText('open'));
    expect(await screen.findByTestId('i-why')).toHaveTextContent('B is off');
    expect(screen.getByTestId('i-b')).toHaveAttribute('aria-describedby', 'why');
    expect(screen.getAllByRole('menuitem')).toHaveLength(2);
  });
});
