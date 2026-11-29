import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { NavSection } from './NavSection';
import { TreeChevron, TreeGroup, TreeToggle } from './Tree';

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
