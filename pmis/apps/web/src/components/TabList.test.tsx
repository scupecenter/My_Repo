import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TabList } from './TabList';
import { RecordLink } from './RecordLink';
import { canViewTransition, withViewTransition } from '@/lib/viewTransition';

afterEach(() => { document.documentElement.removeAttribute('data-motion'); localStorage.clear(); delete (document as unknown as { startViewTransition?: unknown }).startViewTransition; });

describe('MO-3 sliding tab underline', () => {
  it('keeps the tabs and their roles, and wraps them in the tablist', () => {
    render(<TabList aria-label="x"><button role="tab" aria-selected="true">A</button><button role="tab" aria-selected="false">B</button></TabList>);
    const list = screen.getByRole('tablist', { name: 'x' });
    expect(list.className).toContain('mo-tabs');
    expect(screen.getAllByRole('tab')).toHaveLength(2);
  });
});

describe('MO-3 view transition on list to record', () => {
  it('runs the plain navigation when the browser has no View Transitions', () => {
    const go = vi.fn(); withViewTransition(go); expect(go).toHaveBeenCalledTimes(1);
  });
  it('uses the View Transition when allowed, and not under reduced motion', () => {
    const start = vi.fn((cb: () => void) => cb());
    (document as unknown as { startViewTransition: unknown }).startViewTransition = start;
    expect(canViewTransition()).toBe(true);
    withViewTransition(() => undefined);
    expect(start).toHaveBeenCalledTimes(1);
    document.documentElement.setAttribute('data-motion', 'reduced');
    expect(canViewTransition()).toBe(false);
    const go = vi.fn(); withViewTransition(go); expect(go).toHaveBeenCalledTimes(1); expect(start).toHaveBeenCalledTimes(1);
  });
  it('RecordLink renders a normal link with the same href', () => {
    render(<MemoryRouter><RecordLink to="/sites/s1">S1</RecordLink></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'S1' }).getAttribute('href')).toBe('/sites/s1');
  });
});
