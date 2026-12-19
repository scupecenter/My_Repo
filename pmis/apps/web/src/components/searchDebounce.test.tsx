import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { SearchBox } from './TableStandard';
import { SearchInput } from './ui/SearchInput';

// TEST2-27: search typing is debounced centrally: the text echoes at once, the search
// report fires once per pause, Enter flushes, and a pending report is cancelled.
describe('search debounce', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('SearchBox reports once after typing settles, not per keystroke', () => {
    const onChange = vi.fn();
    render(<SearchBox value="" onChange={onChange} testid="sb" />);
    const input = screen.getByTestId('sb');
    fireEvent.change(input, { target: { value: 'S' } });
    fireEvent.change(input, { target: { value: 'SI' } });
    fireEvent.change(input, { target: { value: 'SIT' } });
    expect(input).toHaveValue('SIT');
    expect(onChange).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(250));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('SIT');
  });
  it('SearchBox Enter flushes at once and cancels the pending report', () => {
    const onChange = vi.fn();
    render(<SearchBox value="" onChange={onChange} testid="sb" />);
    const input = screen.getByTestId('sb');
    fireEvent.change(input, { target: { value: 'WM103' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(1000));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
  it('SearchInput onSearch is debounced and clear flushes empty', () => {
    const onSearch = vi.fn();
    const onClear = vi.fn();
    render(<SearchInput aria-label="Search" value="" onSearch={onSearch} onClear={onClear} debounceMs={200} />);
    const input = screen.getByLabelText('Search');
    fireEvent.change(input, { target: { value: 'abc' } });
    expect(input).toHaveValue('abc');
    act(() => vi.advanceTimersByTime(199));
    expect(onSearch).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onSearch).toHaveBeenCalledWith('abc');
    fireEvent.click(screen.getByRole('button', { name: /clear/i }));
    expect(onSearch).toHaveBeenLastCalledWith('');
    expect(onClear).toHaveBeenCalled();
  });
});
