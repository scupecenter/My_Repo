import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EntitySearch, type EntitySearchHook } from './EntityPicker';

const hook: EntitySearchHook = (q) => ({ hits: q.length >= 2 ? [{ id: 'a', label: 'Ann', hint: 'E1', key: 'E1' }, { id: 'b', label: 'Bob', hint: 'E2', key: 'E2' }] : [], done: q.length >= 2 });

describe('FR-12 EntitySearch', () => {
  it('lists hits after 2 characters, hides excluded ones and reports the pick', () => {
    const pick = vi.fn();
    render(<EntitySearch id="p" useSearch={hook} exclude={['b']} onPick={pick} />);
    fireEvent.change(screen.getByTestId('p'), { target: { value: 'a' } });
    expect(screen.queryByTestId('p-opt-E1')).toBeNull();
    fireEvent.change(screen.getByTestId('p'), { target: { value: 'an' } });
    expect(screen.queryByTestId('p-opt-E2')).toBeNull();
    fireEvent.click(screen.getByTestId('p-opt-E1'));
    expect(pick).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(screen.getByTestId('p')).toHaveValue('');
  });
  it('accepts an exclusion rule as a function', () => {
    render(<EntitySearch id="p" useSearch={hook} exclude={(h) => h.key === 'E1'} onPick={() => undefined} />);
    fireEvent.change(screen.getByTestId('p'), { target: { value: 'an' } });
    expect(screen.queryByTestId('p-opt-E1')).toBeNull();
    expect(screen.getByTestId('p-opt-E2')).toBeInTheDocument();
  });
  it('shows a fixed list without typing, disables picked and blocked hits and offers add-all for the rest', () => {
    const all = vi.fn(); const pick = vi.fn();
    const fixed: EntitySearchHook = () => ({ hits: [{ id: 'a', label: 'Ann', key: 'E1' }, { id: 'b', label: 'Bob', key: 'E2' }, { id: 'c', label: 'Cy', key: 'E3' }, { id: 'd', label: 'Di', key: 'E4' }], done: true });
    render(<EntitySearch id="p" useSearch={fixed} alwaysList inline listLabel="results" markPicked={['a']} blocked={(h) => (h.id === 'b' ? 'not you' : undefined)} onPick={pick}
      addAll={{ label: 'Add all', testId: 'p-all', onAll: all }} />);
    expect(screen.getByRole('listbox', { name: 'results' })).toBeInTheDocument();
    expect(screen.getByTestId('p-opt-E1')).toBeDisabled();
    expect(screen.getByTestId('p-opt-E2')).toBeDisabled();
    expect(screen.getByText('not you')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('p-all'));
    expect(all).toHaveBeenCalledWith([expect.objectContaining({ id: 'c' }), expect.objectContaining({ id: 'd' })]);
    expect(pick).not.toHaveBeenCalled();
  });
});
