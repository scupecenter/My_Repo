import { afterEach, describe, expect, it, vi } from 'vitest';
import { printPage } from './printPage';

describe('printPage', () => {
  afterEach(() => { document.body.innerHTML = ''; document.head.querySelectorAll('[data-print-page-style]').forEach((e) => e.remove()); });

  it('prints a record alone: head, a copy with the typed values, foot, orientation; and cleans up after the dialog', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const rec = document.createElement('div');
    rec.innerHTML = '<input id="a" /><textarea></textarea>';
    document.body.appendChild(rec);
    (rec.querySelector('input') as HTMLInputElement).value = 'typed';
    (rec.querySelector('textarea') as HTMLTextAreaElement).value = 'long note';
    printPage({ title: 'Issues 7', product: 'Product', orientation: 'portrait', printedBy: 'Printed by A', footer: 'Internal', record: rec });
    const sheet = document.querySelector('[data-print-sheet]')!;
    expect(print).toHaveBeenCalledOnce();
    expect(document.documentElement).toHaveAttribute('data-printing-record');
    expect(sheet.querySelector('[data-print-title]')!.textContent).toBe('Issues 7');
    expect(sheet.querySelector('input')!.getAttribute('value')).toBe('typed');
    expect(sheet.querySelector('textarea')!.textContent).toBe('long note');
    expect(sheet.querySelector('[data-print-foot]')!.textContent).toBe('Product | Issues 7 | Internal');
    expect(document.head.querySelector('[data-print-page-style]')!.textContent).toContain('A4 portrait');
    window.dispatchEvent(new Event('afterprint'));
    expect(document.querySelector('[data-print-sheet]')).toBeNull();
    expect(document.documentElement).not.toHaveAttribute('data-printing-record');
    expect(document.head.querySelector('[data-print-page-style]')).toBeNull();
  });

  it('prints a view: head with the filters and a foot are added to the page, then removed', () => {
    vi.spyOn(window, 'print').mockImplementation(() => undefined);
    document.body.innerHTML = '<main><p>list</p></main>';
    printPage({ title: 'Issues', product: 'Product', orientation: 'landscape', filters: ['open', 'north'], filtersLabel: 'Filters' });
    expect(document.documentElement).toHaveAttribute('data-printing-view');
    expect(document.querySelector('[data-print-meta]')!.textContent).toBe('Filters: open | north');
    window.dispatchEvent(new Event('afterprint'));
    expect(document.querySelector('[data-print-head]')).toBeNull();
    expect(document.querySelector('[data-print-foot]')).toBeNull();
  });
});
