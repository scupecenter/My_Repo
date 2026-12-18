import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { SideTree, type SideTreeNode } from './SideTree';

const nodes: SideTreeNode[] = [
  { id: 'd:A1', label: 'A1 SAR', count: 8, children: [
    { id: 'r:1', label: 'Region A', count: 5, children: [{ id: 's:s1', label: 'MI101', mono: true, count: 2 }, { id: 's:s2', label: 'MI102', mono: true, count: 3 }] },
    { id: 'r:2', label: 'Region B', count: 3, children: [{ id: 's:s3', label: 'BN201', mono: true, count: 3 }] },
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
});
