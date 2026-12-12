import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import en from '@/i18n/en.json';
import { FieldInput } from './RegisterFields';
import type { RegisterField } from '@/api/types';

const field = (extra: Partial<RegisterField>): RegisterField => ({ code: 'f1', label_en: 'F1', type: 'text', ...extra } as RegisterField);

/** The user picker and the warehouse item input have no visible label of their own: each carries an accessible name. */
describe('register inputs with no visible label have an accessible name', () => {
  it('the user picker is named by its search hint', () => {
    renderApp(<FieldInput field={field({ type: 'user' })} value={null} onChange={() => undefined} />);
    expect(screen.getByRole('textbox', { name: en.picker.search })).toBeInTheDocument();
  });

  it('the warehouse item input is named by the item code label', () => {
    renderApp(<FieldInput field={field({ type: 'warehouse_item' })} value="" onChange={() => undefined} />);
    expect(screen.getByRole('textbox', { name: en.fieldTypes.item_code })).toBeInTheDocument();
  });
});
