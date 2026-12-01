import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PlainInput } from './fieldTypeLibrary';

describe('PlainInput screen kinds (R3-1)', () => {
  it('long text keeps the limit and reports the text', () => {
    const f = vi.fn();
    render(<PlainInput type="longtext" code="b" value="" onChange={f} extra={{ testid: 'b', maxLength: 5 }} />);
    const el = screen.getByTestId('b') as HTMLTextAreaElement;
    expect(el.maxLength).toBe(5);
    fireEvent.change(el, { target: { value: 'abc' } });
    expect(f).toHaveBeenLastCalledWith('abc');
  });
  it('yes/no is a checkbox with the value true or empty', () => {
    const f = vi.fn();
    render(<PlainInput type="yes_no" code="c" value="" onChange={f} extra={{ testid: 'c' }} />);
    fireEvent.click(screen.getByTestId('c'));
    expect(f).toHaveBeenLastCalledWith('true');
  });
  it('a list shows only the screen options, no empty one', () => {
    const f = vi.fn();
    render(<PlainInput type="list" code="l" value="a" onChange={f} extra={{ testid: 'l' }} options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} />);
    const el = screen.getByTestId('l') as HTMLSelectElement;
    expect(el.options.length).toBe(2);
    fireEvent.change(el, { target: { value: 'b' } });
    expect(f).toHaveBeenLastCalledWith('b');
  });
});
