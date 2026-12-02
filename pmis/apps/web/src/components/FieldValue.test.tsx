import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import type { RegisterField } from '@/api/types';
import { FieldValue, relDay } from './FieldValue';
import { showValue } from './RegisterFields';

const list = (colour: string | null): RegisterField => ({
  code: 'status', label_en: 'Status', type: 'list',
  options: [{ value: 'open', label_en: 'Open', label_ar: 'مفتوح', ...(colour ? { colour } : {}) }, { value: 'shut', label_en: 'Shut' }],
} as RegisterField);

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('FieldValue', () => {
  it('shows a list value as a chip in its list colour, plain text without one', () => {
    const { rerender } = render(<FieldValue f={list('#0e7490')} v="open" testid="fv" />);
    expect(screen.getByTestId('fv')).toHaveTextContent('Open');
    expect(screen.getByTestId('fv')).toHaveAttribute('data-colour', '#0e7490');
    rerender(<FieldValue f={list(null)} v="open" testid="fv" />);
    expect(screen.getByTestId('fv')).not.toHaveAttribute('data-colour');
    expect(screen.getByTestId('fv')).toHaveTextContent('Open');
  });
  it('V8: colours off draws the plain text, the stored colour untouched', () => {
    render(<FieldValue f={list('#0e7490')} v="open" colors={false} testid="fv" />);
    expect(screen.getByTestId('fv')).toHaveTextContent('Open');
    expect(screen.getByTestId('fv')).not.toHaveAttribute('data-colour');
  });
  it('0956: a number column that names its currency shows the shared currency format', () => {
    const f = { code: 'amount', label_en: 'Amount', type: 'number', currency: 'LYD' } as unknown as RegisterField;
    render(<FieldValue f={f} v={12500} testid="fv" />);
    expect(screen.getByTestId('fv')).toHaveTextContent('LYD 12,500');
  });
  it('a plain number column keeps its plain text (no currency named)', () => {
    const f = { code: 'qty', label_en: 'Qty', type: 'number' } as unknown as RegisterField;
    render(<FieldValue f={f} v={12500} testid="fv" />);
    expect(screen.getByTestId('fv')).toHaveTextContent('12500');
    expect(screen.getByTestId('fv')).not.toHaveTextContent('LYD');
  });
  it('truncation guard: a currency cell keeps the full amount on hover/focus (title) when it ellipsizes', () => {
    const f = { code: 'amount', label_en: 'Amount', type: 'number', currency: 'LYD' } as unknown as RegisterField;
    render(<FieldValue f={f} v={12500.5} testid="cur-cell" />);
    const el = screen.getByTestId('cur-cell');
    expect(el.className).toContain('truncate');
    expect(el.getAttribute('title')).toBe(el.textContent);
    expect(el.textContent).toContain('12,500.5');
  });

  it('export regression: the CSV (plain) cell of a currency column stays the raw number, no locale text', () => {
    const f = { code: 'amount', label_en: 'Amount', type: 'number', currency: 'LYD' } as unknown as RegisterField;
    const tt = ((k: string) => k) as never;
    expect(showValue(f, 1250.75, 'en', tt)).toContain('LYD');
    expect(showValue(f, 1250.75, 'en', tt, undefined, { plain: true })).toBe('1250.75');
    expect(showValue(f, 12500, 'ar', tt, undefined, { plain: true })).toBe('12500');
  });
  it('A2: the derived risk level shows as a translated word', () => {
    const f = { code: 'risk_level', label_en: 'Risk level', type: 'text' } as unknown as RegisterField;
    render(<FieldValue f={f} v="critical" testid="fv" />);
    expect(screen.getByTestId('fv')).toHaveTextContent('Critical');
  });
  it('draws a percentage as a number with one progress bar', () => {
    const f = { code: 'pct', label_en: 'Done', type: 'percentage' } as unknown as RegisterField;
    render(<FieldValue f={f} v={45} testid="fv" />);
    expect(screen.getByTestId('fv')).toHaveTextContent('45%');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '45');
  });
  it('reads a near date relatively with a tone and keeps the absolute date', () => {
    const f = { code: 'due', label_en: 'Due', type: 'date' } as RegisterField;
    const today = new Date();
    const plus3 = iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3));
    render(<FieldValue f={f} v={plus3} testid="fv" />);
    expect(screen.getByTestId('fv')).toHaveTextContent('in 3 days');
    expect(screen.getByTestId('fv')).toHaveAttribute('title', plus3);
    expect(screen.getByTestId('fv')).toHaveAttribute('data-rel-days', '3');
    // the relative plus absolute text truncates inside its cell instead of overflowing onto the neighbour (RTL overlap, 2026-11-27)
    expect(screen.getByTestId('fv').className).toContain('truncate');
  });
  it('marks a past date late and leaves far dates absolute', () => {
    const f = { code: 'due', label_en: 'Due', type: 'date' } as RegisterField;
    const today = new Date();
    const minus2 = iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 2));
    const { rerender } = render(<FieldValue f={f} v={minus2} testid="fv" />);
    expect(screen.getByTestId('fv').className).toContain('text-lateInk');
    rerender(<FieldValue f={f} v="2099-01-01" testid="fv" />);
    expect(screen.getByTestId('fv')).toHaveTextContent('2099-01-01');
    expect(screen.getByTestId('fv')).not.toHaveAttribute('data-rel-days');
  });
  it('relDay counts calendar days from today', () => {
    const now = new Date(2026, 10, 27);
    expect(relDay('2026-11-27', now)).toBe(0);
    expect(relDay('2026-11-30', now)).toBe(3);
    expect(relDay('2026-11-25', now)).toBe(-2);
    expect(relDay('not a date', now)).toBeNull();
  });
});

describe('a currency per row (2777)', () => {
  const col = { code: 'amount', label_en: 'Amount', type: 'number', currency_field: 'cur' } as unknown as RegisterField;
  it('takes the code of the row, and falls back to the base for an unlisted or empty code', () => {
    const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
    expect(norm(showValue(col, 1500, 'en', ((k: string) => k) as never, undefined, { row: { cur: 'usd' } }))).toContain('$');
    expect(norm(showValue(col, 1500, 'en', ((k: string) => k) as never, undefined, { row: { cur: 'EUR' } }))).toContain('€');
    expect(norm(showValue(col, 1500, 'en', ((k: string) => k) as never, undefined, { row: { cur: 'XXX' } }))).toContain('LYD');
    expect(norm(showValue(col, 1500, 'en', ((k: string) => k) as never, undefined, { row: {} }))).toContain('LYD');
    expect(showValue(col, 1500, 'en', ((k: string) => k) as never, undefined, { plain: true, row: { cur: 'USD' } })).toBe('1500');
  });
});
