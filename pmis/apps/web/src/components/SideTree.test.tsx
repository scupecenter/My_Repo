import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { SideTree, type SideTreeNode } from './SideTree';

const nodes: SideTreeNode[] = [
  { id: 'd:A1', label: 'A1 SAR', count: 8, children: [
    { id: 'r:1', label: 'Tripoli', count: 5, children: [{ id: 's:s1', label: 'MI101', mono: true, count: 2 }, { id: 's:s2', label: 'MI102', mono: true, count: 3 }] },
    { id: 'r:2', label: 'Benghazi', count: 3, children: [{ id: 's:s3', label: 'BN201', mono: true, count: 3 }] },
  ] },
  { id: 'd:A2', label: 'A2 TSSR', count: 7 },
];

function Host() {
  const [sel, setSel] = useState<string | null>(null);
  return <SideTree testid="tr" storageKey="test" nodes={nodes} selected={sel} onSelect={setSel} defaultExpanded={['d:A1']} />;
}

describe('SideTree', () => {
  beforeEach(() => localStorage.clear());
  it('a click expands a branch and selects it; All clears the selection', async () => {
    render(<Host />);
    expect(screen.getByTestId('tr-node-r:1')).toBeInTheDocument(); // the document type opens by default
    expect(screen.queryByTestId('tr-node-s:s1')).toBeNull(); // the region is still closed
    await userEvent.click(screen.getByTestId('tr-node-r:1'));
    expect(screen.getByTestId('tr-node-s:s1')).toBeInTheDocument(); // opened
    expect(screen.getByTestId('tr-node-r:1')).toHaveAttribute('aria-selected', 'true'); // and selected
    await userEvent.click(screen.getByTestId('tr-node-s:s1'));
    expect(screen.getByTestId('tr-node-s:s1')).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByTestId('tr-all'));
    expect(screen.getByTestId('tr-all')).toHaveAttribute('aria-selected', 'true');
  });
  it('the search box filters the tree and keeps the matching paths open', async () => {
    render(<Host />);
    const box = screen.getByTestId('tr-search');
    await userEvent.type(box, 'bn2');
    expect(await screen.findByTestId('tr-node-s:s3')).toBeInTheDocument();
    expect(screen.queryByTestId('tr-node-s:s1')).toBeNull();
    await userEvent.click(screen.getByTestId('tr-node-s:s3'));
    expect(screen.getByTestId('tr-node-s:s3')).toHaveAttribute('aria-selected', 'true');
    await userEvent.clear(box);
    await userEvent.type(box, 'zzzz');
    expect(await screen.findByTestId('tr-none')).toBeInTheDocument();
  });
  it('the arrows move and open, Enter selects', async () => {
    render(<Host />);
    const region = screen.getByTestId('tr-node-r:1');
    fireEvent.focus(region);
    fireEvent.keyDown(region, { key: 'ArrowDown' });
    await waitFor(() => expect(screen.getByTestId('tr-node-r:2')).toHaveFocus());
    fireEvent.keyDown(screen.getByTestId('tr-node-r:2'), { key: 'ArrowRight' });
    expect(await screen.findByTestId('tr-node-s:s3')).toBeInTheDocument(); // opened the branch
    fireEvent.keyDown(screen.getByTestId('tr-node-r:2'), { key: 'Enter' });
    expect(screen.getByTestId('tr-node-r:2')).toHaveAttribute('aria-selected', 'true');
  });
  it('collapses to a button and reopens, remembered per user', async () => {
    const u = render(<Host />);
    await userEvent.click(screen.getByTestId('tr-collapse'));
    expect(screen.queryByTestId('tr-tree')).toBeNull();
    u.unmount();
    render(<Host />);
    expect(screen.queryByTestId('tr-tree')).toBeNull(); // remembered
    await userEvent.click(screen.getByTestId('tr-expand'));
    expect(screen.getByTestId('tr-tree')).toBeInTheDocument();
  });
  it('typing a character on a node opens the tree search', async () => {
    render(<Host />);
    const region = screen.getByTestId('tr-node-r:1');
    fireEvent.focus(region);
    fireEvent.keyDown(region, { key: 'b' });
    await waitFor(() => expect(screen.getByTestId('tr-search')).toHaveValue('b'));
    expect(screen.getByTestId('tr-search')).toHaveFocus(); // the box has the focus, so the next keys go into it
    await userEvent.keyboard('n');
    expect(screen.getByTestId('tr-search')).toHaveValue('bn');
    expect(await screen.findByTestId('tr-node-r:2')).toBeInTheDocument();
    expect(screen.queryByTestId('tr-node-r:1')).toBeNull();
  });
  it('ArrowLeft closes an open branch', async () => {
    render(<Host />);
    const d = screen.getByTestId('tr-node-d:A1');
    fireEvent.focus(d);
    fireEvent.keyDown(d, { key: 'ArrowLeft' });
    await waitFor(() => expect(screen.queryByTestId('tr-node-r:1')).toBeNull());
  });
  it('drag-resize stores the final width, in range, and a new mount reads it', () => {
    const u = render(<Host />);
    const bar = screen.getByTestId('tr-resize');
    fireEvent.pointerDown(bar, { clientX: 300 });
    fireEvent(window, Object.assign(new Event('pointermove'), { clientX: 360 }));
    fireEvent(window, Object.assign(new Event('pointermove'), { clientX: 400 }));
    fireEvent(window, new Event('pointerup'));
    expect(localStorage.getItem('sidetree.test.w')).toBe('360'); // 260 + (400 - 300)
    u.unmount();
    render(<Host />);
    expect(screen.getByTestId('tr')).toHaveStyle({ width: '360px' });
  });
  it('a11y: Enter on the focused All item clears the selection instead of picking the first node', async () => {
    render(<Host />);
    await userEvent.click(screen.getByTestId('tr-node-d:A1'));
    expect(screen.getByTestId('tr-node-d:A1')).toHaveAttribute('aria-selected', 'true');
    const all = screen.getByTestId('tr-all');
    fireEvent.focus(all);
    fireEvent.keyDown(all, { key: 'Enter' });
    expect(all).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('tr-node-d:A1')).toHaveAttribute('aria-selected', 'false');
  });
  it('a11y: ArrowDown from All lands on the first node', async () => {
    render(<Host />);
    const all = screen.getByTestId('tr-all');
    fireEvent.focus(all);
    fireEvent.keyDown(all, { key: 'ArrowDown' });
    await waitFor(() => expect(screen.getByTestId('tr-node-d:A1')).toHaveFocus());
  });
  it('a11y: the resize separator works from the keyboard and stores the width', () => {
    render(<Host />);
    const bar = screen.getByTestId('tr-resize');
    expect(bar).toHaveAttribute('tabindex', '0');
    expect(bar).toHaveAttribute('aria-valuenow', '260');
    fireEvent.keyDown(bar, { key: 'ArrowRight' });
    expect(bar).toHaveAttribute('aria-valuenow', '276');
    expect(localStorage.getItem('sidetree.test.w')).toBe('276');
    fireEvent.keyDown(bar, { key: 'ArrowLeft' });
    expect(bar).toHaveAttribute('aria-valuenow', '260');
  });
  it('the mobile drawer opens from the toolbar button and a pick closes it', async () => {
    render(<Host />);
    await userEvent.click(screen.getByTestId('tr-open-drawer'));
    const drawer = await screen.findByTestId('tr-drawer');
    expect(drawer).toBeInTheDocument();
    await userEvent.click(within(drawer).getByTestId('tr-all'));
    await waitFor(() => expect(screen.queryByTestId('tr-drawer')).toBeNull());
  });
});
