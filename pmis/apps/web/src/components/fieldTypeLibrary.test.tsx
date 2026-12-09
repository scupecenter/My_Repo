import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';
import { FieldInput } from './RegisterFields';
import type { RegisterField } from '@/api/types';

/** F17 (9529): a dependent list offers only the children of the parent value the record holds. */
const child = (over: Partial<RegisterField> = {}): RegisterField => ({
  code: 'sub_region', label_en: 'Sub Region', type: 'list', parent_field: 'region',
  options: [
    { value: 'TR-W', label_en: 'Tripoli West', parent: 'TR' },
    { value: 'TR-E', label_en: 'Tripoli East', parent: 'TR' },
    { value: 'BG-N', label_en: 'Benghazi North', parent: 'BG' },
    { value: 'FREE', label_en: 'No parent' },
  ],
  ...over,
} as RegisterField);
const wrap = (f: RegisterField, values?: Record<string, unknown>) =>
  render(<I18nextProvider i18n={i18n}><FieldInput field={f} value="" onChange={() => undefined} ctx={{ values }} /></I18nextProvider>);

describe('FieldInput dependent list (9529)', () => {
  it('offers only the children of the parent value, plus the values without a parent', () => {
    wrap(child(), { region: 'TR' });
    const options = screen.getByTestId('reg-field-sub_region').querySelectorAll('option');
    const values = [...options].map((o) => o.value);
    expect(values).toEqual(['', 'TR-W', 'TR-E', 'FREE']);
  });
  it('offers everything while the parent is empty or no parent field is named', () => {
    wrap(child(), { region: '' });
    expect(screen.getByTestId('reg-field-sub_region').querySelectorAll('option').length).toBe(5);
    wrap(child({ parent_field: undefined }), { region: 'TR' });
    expect(screen.getAllByTestId('reg-field-sub_region')[1]!.querySelectorAll('option').length).toBe(5);
  });
});
