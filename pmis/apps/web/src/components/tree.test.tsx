import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { NavSection } from './NavSection';
import { Tree, TreeActions, TreeChevron, TreeCount, TreeGroup, TreeToggle, useTreeOpen } from './Tree';

describe('Tree primitive (LI-6)', () => {
  it('a toggle reports its state and flips on click', () => {
    const on = vi.fn();
    const { rerender } = render(<TreeToggle open={false} label="Expand: A" onToggle={on} testid="t" />);
    const b = screen.getByTestId('t');
    expect(b.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(b);
    expect(on).toHaveBeenCalledTimes(1);
    rerender(<TreeToggle open label="Collapse: A" onToggle={on} testid="t" />);
    expect(screen.getByTestId('t').getAttribute('aria-expanded')).toBe('true');
  });

  it('the arrow towards the end opens and the arrow towards the start closes', () => {
    document.documentElement.dir = 'ltr';
    const on = vi.fn();
    const { rerender } = render(<TreeToggle open={false} label="x" onToggle={on} testid="t" />);
    fireEvent.keyDown(screen.getByTestId('t'), { key: 'ArrowRight' });
    expect(on).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByTestId('t'), { key: 'ArrowLeft' });
    expect(on).toHaveBeenCalledTimes(1); // already closed
    rerender(<TreeToggle open label="x" onToggle={on} testid="t" />);
    fireEvent.keyDown(screen.getByTestId('t'), { key: 'ArrowLeft' });
    expect(on).toHaveBeenCalledTimes(2);
  });

  it('in RTL the keys swap', () => {
    document.documentElement.dir = 'rtl';
    const on = vi.fn();
    render(<TreeToggle open={false} label="x" onToggle={on} testid="t" />);
    fireEvent.keyDown(screen.getByTestId('t'), { key: 'ArrowRight' });
    expect(on).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId('t'), { key: 'ArrowLeft' });
    expect(on).toHaveBeenCalledTimes(1);
    document.documentElement.dir = 'ltr';
  });

  it('the arrow mirrors in RTL and turns down when open, and a group is indented', () => {
    const { container } = render(<><TreeChevron open /><TreeGroup testid="g">x</TreeGroup></>);
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('rotate-90');
    expect(screen.getByTestId('g').className).toContain('ms-6');
  });
});

describe('NavSection (DS-5)', () => {
  beforeEach(() => localStorage.clear());
  it('collapses, remembers it, and hides its action while closed', () => {
    const { unmount } = renderApp(<NavSection id="recent" title="Recent" testid="sec" actions={<button type="button">Clear</button>}><p>row</p></NavSection>);
    expect(screen.getByText('row')).toBeInTheDocument();
    expect(screen.getByText('Clear')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sec-toggle'));
    expect(screen.queryByText('row')).toBeNull();
    expect(screen.queryByText('Clear')).toBeNull();
    expect(JSON.parse(localStorage.getItem('pmis.nav.sections_closed') ?? '[]')).toEqual(['recent']);
    unmount();
    renderApp(<NavSection id="recent" title="Recent" testid="sec"><p>row</p></NavSection>);
    expect(screen.queryByText('row')).toBeNull();
  });
});

describe('Tree primitive, rest of LI-6', () => {
  beforeEach(() => localStorage.clear());
  it('the arrow has a 32 px hit area, the tree has role=tree, a count shows and actions are in the row', () => {
    render(<Tree label="T" testid="tr"><TreeToggle open={false} label="x" onToggle={() => {}} testid="t" /><TreeCount n={12} testid="c" /><TreeActions testid="a"><button type="button">go</button></TreeActions></Tree>);
    expect(screen.getByTestId('t').className).toContain('min-h-8');
    expect(screen.getByTestId('tr').getAttribute('role')).toBe('tree');
    expect(screen.getByTestId('c').textContent).toBe('12');
    expect(screen.getByTestId('a').className).toContain('group-hover:opacity-100');
  });
  it('the open branches are saved and come back', () => {
    function Probe() { const { isOpen, toggle } = useTreeOpen('pmis.test.tree', ['a']); return <button type="button" data-testid="p" onClick={() => toggle('b')}>{isOpen('a') ? 'a' : '-'}{isOpen('b') ? 'b' : '-'}</button>; }
    const { unmount } = render(<Probe />);
    expect(screen.getByTestId('p').textContent).toBe('a-');
    fireEvent.click(screen.getByTestId('p'));
    unmount();
    render(<Probe />);
    expect(screen.getByTestId('p').textContent).toBe('ab');
  });
});

describe('NavSection count', () => {
  it('shows the count next to the title', () => {
    renderApp(<NavSection id="fav" title="Favourites" testid="sec2" count={3}><p>row</p></NavSection>);
    expect(screen.getByTestId('sec2-count').textContent).toBe('3');
  });
});
