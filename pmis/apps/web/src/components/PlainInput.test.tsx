import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PlainFile, PlainInput } from './fieldTypeLibrary';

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
  it('radio, time and search controls report the change, keep the name and the key handler', () => {
    const f = vi.fn(), k = vi.fn();
    render(<>
      <PlainInput type="radio" code="r" value="" onChange={f} extra={{ testid: 'r', name: 'grp' }} />
      <PlainInput type="time" code="t" value="08:00" onChange={f} extra={{ testid: 't' }} />
      <PlainInput type="search" code="s" value="" onChange={f} extra={{ testid: 's', onKeyDown: k, 'aria-label': 'find' }} />
    </>);
    const r = screen.getByTestId('r') as HTMLInputElement;
    expect(r.type).toBe('radio'); expect(r.name).toBe('grp');
    fireEvent.click(r);
    expect(f).toHaveBeenLastCalledWith('true');
    expect((screen.getByTestId('t') as HTMLInputElement).type).toBe('time');
    fireEvent.change(screen.getByTestId('t'), { target: { value: '09:30' } });
    expect(f).toHaveBeenLastCalledWith('09:30');
    fireEvent.keyDown(screen.getByTestId('s'), { key: 'Enter' });
    expect(k).toHaveBeenCalled();
    expect(screen.getByLabelText('find')).toBeInTheDocument();
  });
  it('a list option keeps its own test id and title', () => {
    render(<PlainInput type="list" code="l" value="a" onChange={() => undefined} extra={{ testid: 'l' }} options={[{ value: 'a', label: 'A', testid: 'opt-a', title: 'tip' }]} />);
    expect(screen.getByTestId('opt-a')).toHaveAttribute('title', 'tip');
  });
  it('a list can group options under an optgroup', () => {
    render(<PlainInput type="list" code="g" value="" onChange={() => undefined} extra={{ testid: 'g' }} options={[{ value: '', label: 'none' }, { value: 'a', label: 'A', group: 'Mine' }, { value: 'b', label: 'B', group: 'Shared' }]} />);
    const el = screen.getByTestId('g') as HTMLSelectElement;
    expect(el.querySelectorAll('optgroup').length).toBe(2);
    expect(el.options.length).toBe(3);
  });
  it('a file control gives the file and a reset', () => {
    const f = vi.fn();
    render(<PlainFile onFile={f} extra={{ testid: 'fl', accept: '.xlsx' }} />);
    const el = screen.getByTestId('fl') as HTMLInputElement;
    expect(el.accept).toBe('.xlsx');
    const file = new File(['x'], 'a.xlsx');
    fireEvent.change(el, { target: { files: [file] } });
    expect(f.mock.calls[0]![0]).toBe(file);
    expect(typeof f.mock.calls[0]![1]).toBe('function');
  });
  it('month, color and range controls keep their type, limits and label (R3-1 part 5)', () => {
    const f = vi.fn();
    render(<>
      <PlainInput type="month" code="m" value="2026-12" onChange={f} extra={{ testid: 'm', min: '2026-01', max: '2027-12' }} />
      <PlainInput type="color" code="c" value="#aabbcc" onChange={f} extra={{ testid: 'c', 'aria-label': 'tone' }} />
      <PlainInput type="range" code="r" value="40" onChange={f} extra={{ testid: 'r', min: 0, max: 100, step: 'any' }} />
      <PlainInput type="datetime-local" code="dt" value="" onChange={f} extra={{ testid: 'dt' }} />
    </>);
    const m = screen.getByTestId('m') as HTMLInputElement;
    expect(m.type).toBe('month'); expect(m.min).toBe('2026-01'); expect(m.max).toBe('2027-12');
    const c = screen.getByTestId('c') as HTMLInputElement;
    expect(c.type).toBe('color');
    expect(screen.getByLabelText('tone')).toBeInTheDocument();
    const r = screen.getByTestId('r') as HTMLInputElement;
    expect(r.type).toBe('range'); expect(r.min).toBe('0'); expect(r.max).toBe('100');
    fireEvent.change(r, { target: { value: '55' } });
    expect(f).toHaveBeenLastCalledWith('55');
    const d = screen.getByTestId('dt') as HTMLInputElement;
    expect(d.type).toBe('datetime-local');
    fireEvent.change(d, { target: { value: '2026-12-03T18:00' } });
    expect(f).toHaveBeenLastCalledWith('2026-12-03T18:00');
  });
  it('carries autoFocus, readOnly, lang, role and the focus handler on text and switch controls (R3-1 part 3)', () => {
    const f = vi.fn(), foc = vi.fn();
    render(<>
      <PlainInput type="text" code="t" value="x" onChange={f} extra={{ testid: 't', readOnly: true, lang: 'ar', onFocus: foc, autoFocus: true }} />
      <PlainInput type="yes_no" code="y" value="true" onChange={f} extra={{ testid: 'y', role: 'switch' }} />
    </>);
    const t = screen.getByTestId('t') as HTMLInputElement;
    expect(t.readOnly).toBe(true);
    expect(t.lang).toBe('ar');
    fireEvent.focus(t);
    expect(foc).toHaveBeenCalled();
    expect(screen.getByTestId('y').getAttribute('role')).toBe('switch');
  });
});
