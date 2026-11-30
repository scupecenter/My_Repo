import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

describe('Tooltip (DS-4 stage 3)', () => {
  it('renders only the child when the text is empty', () => {
    render(<Tooltip text=""><button type="button">Plain</button></Tooltip>);
    expect(screen.getByText('Plain')).toBeInTheDocument();
  });
});
