import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import type { RegisterField } from '@/api/types';
import { EntityForm } from './EntityForm';
import { FIELD_TYPE_CODES, fieldInputFor } from './fieldTypeLibrary';

const fields = [
  { code: 'title', label_en: 'Title', label_ar: 'العنوان', type: 'text', required: true },
  { code: 'qty', label_en: 'Quantity', type: 'number' },
  { code: 'ok', label_en: 'Done', type: 'yes_no' },
  { code: 'st', label_en: 'Status', type: 'list', options: [{ value: 'a', label_en: 'Alpha' }, { value: 'b', label_en: 'Beta' }] },
] as unknown as RegisterField[];

describe('EntityForm and the field-type library (E1)', () => {
  it('draws one input per field type and reports each change by field code', () => {
    const onChange = vi.fn();
    render(<EntityForm fields={fields} data={{ title: 'x' }} onChange={onChange} />);
    fireEvent.change(screen.getByTestId('reg-field-title'), { target: { value: 'y' } });
    expect(onChange).toHaveBeenLastCalledWith('title', 'y');
    fireEvent.change(screen.getByTestId('reg-field-qty'), { target: { value: '4' } });
    expect(onChange).toHaveBeenLastCalledWith('qty', 4);
    fireEvent.click(screen.getByTestId('reg-field-ok'));
    expect(onChange).toHaveBeenLastCalledWith('ok', true);
    fireEvent.change(screen.getByTestId('reg-field-st'), { target: { value: 'b' } });
    expect(onChange).toHaveBeenLastCalledWith('st', 'b');
  });
  it('shows the problem of a field and locks every input when read only', () => {
    render(<EntityForm fields={fields} data={{}} onChange={() => undefined} issues={{ title: { code: 'required' } as never }} readOnly />);
    expect(screen.getByTestId('entity-error-title')).toBeInTheDocument();
    expect(screen.getByTestId('reg-field-title')).toBeDisabled();
  });
  it('labels the fields in Arabic when the language is Arabic', async () => {
    await i18n.changeLanguage('ar');
    render(<EntityForm fields={fields} data={{}} onChange={() => undefined} />);
    expect(screen.getByText('العنوان')).toBeInTheDocument();
    await i18n.changeLanguage('en');
  });
  it('has one input for every contract type and a text input for an unknown one', () => {
    for (const c of ['date', 'number', 'yes_no', 'list', 'external_party', 'user', 'multi_user', 'multi_site', 'file', 'child_list', 'multi_list', 'warehouse_item']) expect(FIELD_TYPE_CODES).toContain(c);
    expect(fieldInputFor('nothing_known')).toBeTypeOf('function');
  });

  it('a screen can give a field its own test id, limits and hint, and a one-column layout (R3-1)', () => {
    render(<EntityForm fields={fields.filter((f) => f.code === 'qty')} data={{ qty: 2 }} onChange={() => {}} columns={1}
      extras={{ qty: { testid: 'my-qty', min: 0, max: 100, step: '0.001', placeholder: 'p' } }} />);
    const el = screen.getByTestId('my-qty');
    expect(el).toHaveAttribute('min', '0');
    expect(el).toHaveAttribute('max', '100');
    expect(el).toHaveAttribute('step', '0.001');
    expect(el).toHaveAttribute('placeholder', 'p');
    expect(screen.getByTestId('entity-form').className).not.toContain('sm:grid-cols-2');
  });
});
