import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';
import { FieldInput } from './RegisterFields';
import type { RegisterField } from '@/api/types';

const field = (extra: Partial<RegisterField>): RegisterField => ({ code: 'sc_serial', label_en: 'Serial', type: 'text', ...extra } as RegisterField);
const wrap = (f: RegisterField, disabled = false) => render(<I18nextProvider i18n={i18n}><FieldInput field={f} value="" onChange={() => undefined} disabled={disabled} /></I18nextProvider>);

describe('FieldInput for a scan column', () => {
  it('shows the scan button next to the text input', () => {
    wrap(field({ scan: true }));
    expect(screen.getByTestId('reg-field-sc_serial')).toBeInTheDocument();
    expect(screen.getByTestId('reg-field-sc_serial-scan')).toBeInTheDocument();
  });
  it('shows no button for a plain text column or a read-only one', () => {
    wrap(field({}));
    expect(screen.queryByTestId('reg-field-sc_serial-scan')).not.toBeInTheDocument();
  });
  it('shows no button when the field is disabled', () => {
    wrap(field({ scan: true }), true);
    expect(screen.queryByTestId('reg-field-sc_serial-scan')).not.toBeInTheDocument();
  });
});
