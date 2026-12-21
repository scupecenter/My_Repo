import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { currentFilter, DefaultFilterBar, loadDefaultFilter, noOwnFilter, saveDefaultFilter, sameFilter } from './dashboardDefaultFilter';

describe('dashboard default filter (DB-P9)', () => {
  beforeEach(() => localStorage.clear());
  it('keeps one default per user in this browser', () => {
    saveDefaultFilter('u1', { region_id: 'r1' });
    expect(loadDefaultFilter('u1')).toEqual({ region_id: 'r1' });
    expect(loadDefaultFilter('u2')).toBeNull();
    saveDefaultFilter('u1', null);
    expect(loadDefaultFilter('u1')).toBeNull();
  });
  it('ignores unknown keys and applies only when the page has no filter of its own', () => {
    localStorage.setItem('dash.defaultFilter.u1', JSON.stringify({ region_id: 'r1', evil: 'x' }));
    expect(loadDefaultFilter('u1')).toEqual({ region_id: 'r1' });
    expect(noOwnFilter(new URLSearchParams(''))).toBe(true);
    expect(noOwnFilter(new URLSearchParams('stream=a'))).toBe(false);
    expect(sameFilter(currentFilter(new URLSearchParams('region_id=r1')), { region_id: 'r1' })).toBe(true);
  });
  it('offers to save the current filter, then shows that it is active and can be removed', () => {
    const sp = new URLSearchParams('region_id=r1');
    const { rerender } = render(<DefaultFilterBar user="u1" sp={sp} banner onClear={() => undefined} />);
    expect(screen.queryByTestId('dash-default-active')).toBeNull();
    fireEvent.click(screen.getByTestId('dash-default-save'));
    rerender(<DefaultFilterBar user="u1" sp={new URLSearchParams('region_id=r1')} banner onClear={() => undefined} />);
    expect(screen.getByTestId('dash-default-active')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('dash-default-remove'));
    expect(loadDefaultFilter('u1')).toBeNull();
  });
  it('hides the label when the banner option is off', () => {
    saveDefaultFilter('u1', { region_id: 'r1' });
    render(<DefaultFilterBar user="u1" sp={new URLSearchParams('region_id=r1')} banner={false} onClear={() => undefined} />);
    expect(screen.queryByTestId('dash-default-active')).toBeNull();
  });
});
