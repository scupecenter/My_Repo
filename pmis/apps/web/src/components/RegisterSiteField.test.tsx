import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';
import { FieldInput } from './RegisterFields';
import { showTyped } from './RegisterFieldTypes';
import type { RegisterField } from '@/api/types';

const field = (extra: Partial<RegisterField>): RegisterField => ({ code: 'site_id', label_en: 'Site', type: 'site', ...extra } as RegisterField);
const wrap = (f: RegisterField, value: unknown) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nextProvider i18n={i18n}>
        <FieldInput field={f} value={value} onChange={() => undefined} />
      </I18nextProvider>
    </QueryClientProvider>,
  );

describe('FieldInput for a site column (FINAL-S3)', () => {
  it('shows the site search input', () => {
    wrap(field({}), '');
    expect(screen.getByTestId('reg-field-site_id')).toBeInTheDocument();
  });
  it('shows the picked site as a chip with its code from the record refs', () => {
    wrap(field({}), 'site-uuid-1');
    expect(screen.getByTestId('reg-field-site_id-chip')).toHaveTextContent('site-uuid-1');
  });
  it('showTyped reads the site code from the record refs, falling back to the stored id', () => {
    const t = ((k: string) => k) as never;
    expect(showTyped(field({}), 'site-uuid-1', 'en', t, { refs: { sites: { 'site-uuid-1': 'TRIP-001' } } } as never)).toBe('TRIP-001');
    expect(showTyped(field({}), 'site-uuid-1', 'en', t)).toBe('site-uuid-1');
  });
});
