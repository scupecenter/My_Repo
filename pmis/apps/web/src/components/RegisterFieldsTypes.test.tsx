import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';
import { FieldInput } from './RegisterFields';
import type { RegisterField } from '@/api/types';

const field = (extra: Partial<RegisterField>): RegisterField => ({ code: 'c1', label_en: 'C1', type: 'text', ...extra } as RegisterField);
const wrap = (f: RegisterField) => render(<I18nextProvider i18n={i18n}><FieldInput field={f} value="" onChange={() => undefined} /></I18nextProvider>);

describe('FieldInput for the register-columns types (0.15.2778)', () => {
  it('long_text is a textarea', () => {
    wrap(field({ type: 'long_text' }));
    expect(screen.getByTestId('reg-field-c1').tagName).toBe('TEXTAREA');
  });
  it('email, phone and link use their input types, left-to-right', () => {
    const { unmount } = wrap(field({ type: 'email' }));
    expect(screen.getByTestId('reg-field-c1')).toHaveAttribute('type', 'email');
    unmount();
    const { unmount: u2 } = wrap(field({ type: 'phone' }));
    expect(screen.getByTestId('reg-field-c1')).toHaveAttribute('type', 'tel');
    u2();
    wrap(field({ type: 'link' }));
    expect(screen.getByTestId('reg-field-c1')).toHaveAttribute('type', 'url');
  });
  it('datetime is a datetime-local input', () => {
    wrap(field({ type: 'datetime' }));
    expect(screen.getByTestId('reg-field-c1')).toHaveAttribute('type', 'datetime-local');
  });
  it('currency allows cents, percentage is capped 0 to 100', () => {
    const { unmount } = wrap(field({ type: 'currency' }));
    expect(screen.getByTestId('reg-field-c1')).toHaveAttribute('step', '0.01');
    unmount();
    wrap(field({ type: 'percentage' }));
    expect(screen.getByTestId('reg-field-c1')).toHaveAttribute('min', '0');
    expect(screen.getByTestId('reg-field-c1')).toHaveAttribute('max', '100');
  });
  it('computed and auto_number are read-only (filled by the server, never typed)', () => {
    const { unmount } = wrap(field({ type: 'computed' }));
    expect(screen.getByTestId('reg-field-c1')).toHaveAttribute('readonly');
    unmount();
    wrap(field({ type: 'auto_number' }));
    expect(screen.getByTestId('reg-field-c1')).toHaveAttribute('readonly');
  });
});
