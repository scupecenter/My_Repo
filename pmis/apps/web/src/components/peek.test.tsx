import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { DrawerFrame } from './DrawerFrame';
import { PeekCtx, PeekLink } from './PeekLink';

describe('PeekLink (R3-25)', () => {
  it('is an ordinary link outside a drawer', () => {
    renderApp(<PeekLink registerKey="issues" id="r1" label="Issues: A" testid="p">A</PeekLink>);
    expect(screen.getByTestId('p').getAttribute('href')).toBe('/registers/issues?record=r1');
  });

  it('opens the record in the panel on a plain click, and leaves Ctrl-click to the browser', () => {
    const peek = vi.fn();
    renderApp(<PeekCtx.Provider value={peek}><PeekLink registerKey="issues" id="r1" label="Issues: A" testid="p">A</PeekLink></PeekCtx.Provider>);
    fireEvent.click(screen.getByTestId('p'));
    expect(peek).toHaveBeenCalledWith({ key: 'issues', id: 'r1', label: 'Issues: A' });
    fireEvent.click(screen.getByTestId('p'), { ctrlKey: true });
    fireEvent.click(screen.getByTestId('p'), { metaKey: true });
    expect(peek).toHaveBeenCalledTimes(1);
  });
});

describe('DrawerFrame trail (R3-25)', () => {
  it('shows the path, goes back one step and opens the shown record in a new tab', () => {
    const back = vi.fn();
    renderApp(
      <DrawerFrame name="t" testid="d" open onClose={() => {}} trail={{ labels: ['Procurement', 'Issues: A', 'Quality: B'], onBack: back, href: '/registers/quality?record=b' }}>
        <p>body</p>
      </DrawerFrame>,
    );
    const trail = screen.getByTestId('drawer-trail');
    expect(trail.textContent).toContain('Procurement');
    expect(trail.textContent).toContain('Quality: B');
    fireEvent.click(screen.getByTestId('drawer-trail-back'));
    expect(back).toHaveBeenCalledTimes(1);
    const tab = screen.getByTestId('drawer-trail-tab');
    expect(tab.getAttribute('href')).toBe('/registers/quality?record=b');
    expect(tab.getAttribute('target')).toBe('_blank');
  });

  it('shows no trail bar for a record opened directly', () => {
    renderApp(<DrawerFrame name="t" testid="d" open onClose={() => {}} trail={{ labels: ['Procurement'], onBack: () => {}, href: '/x' }}><p>body</p></DrawerFrame>);
    expect(screen.queryByTestId('drawer-trail')).toBeNull();
  });
});
