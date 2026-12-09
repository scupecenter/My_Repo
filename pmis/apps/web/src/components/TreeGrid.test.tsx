import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { TreeGrid, type TreeNode } from './TreeGrid';

const NODES: TreeNode[] = [{ id: 'r', label: 'Region', children: [{ id: 's', label: 'Site', lazy: true, children: [{ id: 't', label: 'Task' }] }] }];
function Host() {
  const [open, setOpen] = useState(new Set<string>());
  return <MemoryRouter><TreeGrid testid="tg" label="Tree" nodes={NODES} open={open} onToggle={(id, on) => setOpen((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n; })} /></MemoryRouter>;
}

describe('TreeGrid', () => {
  it('Right opens, Left closes, levels are exposed', () => {
    render(<Host />);
    const g = screen.getByTestId('tg-grid');
    expect(screen.queryByTestId('tg-row-s')).toBeNull();
    fireEvent.keyDown(g, { key: 'ArrowRight' });
    expect(screen.getByTestId('tg-row-r').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('tg-row-s').getAttribute('aria-level')).toBe('2');
    fireEvent.keyDown(g, { key: 'ArrowRight' });
    fireEvent.keyDown(g, { key: 'ArrowRight' });
    fireEvent.keyDown(g, { key: 'ArrowRight' });
    expect(screen.getByTestId('tg-row-t').getAttribute('aria-level')).toBe('3');
    fireEvent.keyDown(g, { key: 'ArrowLeft' });
    expect(screen.getByTestId('tg-row-s').getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(g, { key: 'ArrowLeft' });
    expect(screen.queryByTestId('tg-row-t')).toBeNull();
  });
  it('the toggle button opens a row', () => {
    render(<Host />);
    fireEvent.click(screen.getByTestId('tg-toggle-r'));
    expect(screen.getByTestId('tg-row-s')).toBeTruthy();
  });
});
