import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { hiddenByRule, ruleHolds, rulesOf } from './showIf';
import { applyFormat, RichText } from './richText';
import { RichNote } from '@/components/RichNote';
import { sectionsFor, visibleData } from './registerForms';
import type { RegisterDefinition } from '@/api/types';

describe('N-084 show-if', () => {
  it('tests each operator', () => {
    expect(ruleHolds({ field: 'a', op: 'eq', value: 'x' }, { a: 'x' })).toBe(true);
    expect(ruleHolds({ field: 'a', op: 'ne', value: 'x' }, { a: 'x' })).toBe(false);
    expect(ruleHolds({ field: 'a', op: 'in', value: ['x', 'y'] }, { a: 'y' })).toBe(true);
    expect(ruleHolds({ field: 'a', op: 'filled' }, { a: '' })).toBe(false);
    expect(ruleHolds({ field: 'a', op: 'empty' }, {})).toBe(true);
    expect(ruleHolds({ field: 'a', op: 'in', value: ['x'] }, { a: ['x', 'z'] })).toBe(true);
  });
  it('a controlling column that is hidden counts as empty, and a loop never hides', () => {
    const rules = rulesOf([{ code: 'b', show_if: { field: 'a', op: 'eq', value: '1' } }, { code: 'c', show_if: { field: 'b', op: 'filled' } }]);
    expect(hiddenByRule('c', rules, { a: '2', b: 'v' })).toBe(true);
    expect(hiddenByRule('c', rules, { a: '1', b: 'v' })).toBe(false);
    const loop = rulesOf([{ code: 'a', show_if: { field: 'b', op: 'filled' } }, { code: 'b', show_if: { field: 'a', op: 'filled' } }]);
    expect(() => hiddenByRule('a', loop, {})).not.toThrow();
  });
  it('the form drops a hidden column from the sections and from the values sent', () => {
    const def = { register_key: 'custom_x', name_en: 'X', fields: [
      { code: 'kind', label_en: 'Kind', type: 'text' },
      { code: 'why', label_en: 'Why', type: 'text', required: true, show_if: { field: 'kind', op: 'eq', value: 'other' } },
    ] } as unknown as RegisterDefinition;
    expect(sectionsFor(def, { kind: 'a' }).flatMap((s) => s.fields.map((f) => f.code))).toEqual(['kind']);
    expect(sectionsFor(def, { kind: 'other' }).flatMap((s) => s.fields.map((f) => f.code))).toEqual(['kind', 'why']);
    expect(visibleData(def, { kind: 'a', why: 'stale' })).toEqual({ kind: 'a' });
  });
});

describe('N-084 rich note', () => {
  it('applies bold, italic and bullets to the selection', () => {
    expect(applyFormat('abc def', 4, 7, 'bold').text).toBe('abc **def**');
    expect(applyFormat('abc def', 0, 3, 'italic').text).toBe('*abc* def');
    expect(applyFormat('one\ntwo', 0, 7, 'bullet').text).toBe('- one\n- two');
  });
  it('shows formatted text without HTML', () => {
    render(<RichText value={'**bold** and <b>raw</b>\n\n- one\n- two'} />);
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(screen.getByTestId('rich-text').innerHTML).not.toContain('<b>');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
  it('the toolbar changes the value of the field', async () => {
    const u = userEvent.setup();
    const on = vi.fn();
    render(<RichNote id="reg-field-remark" value="hello" onChange={on} />);
    await u.click(screen.getByTestId('reg-field-remark-bullet'));
    expect(on).toHaveBeenCalledWith('- hello');
  });
});
