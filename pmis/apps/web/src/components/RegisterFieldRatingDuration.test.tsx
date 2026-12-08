import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';
import { FieldInput, showValue } from './RegisterFields';
import { fmtDuration, parseDuration } from './RegisterFieldTypes';
import type { RegisterField } from '@/api/types';
import type { useTranslation } from 'react-i18next';

const field = (extra: Partial<RegisterField>): RegisterField => ({ code: 'rt_score', label_en: 'Score', type: 'rating', ...extra } as RegisterField);
const t = ((key: string) => key) as unknown as ReturnType<typeof useTranslation>['t'];

describe('a rating column', () => {
  it('shows ten stars and reports the count clicked', () => {
    const onChange = vi.fn();
    render(<I18nextProvider i18n={i18n}><FieldInput field={field({})} value={4} onChange={onChange} /></I18nextProvider>);
    expect(screen.getByTestId('reg-field-rt_score-star-10')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('reg-field-rt_score-star-7'));
    expect(onChange).toHaveBeenCalledWith(7);
  });
  it('reads as stars with the count', () => {
    expect(showValue(field({}), 8, 'en', t)).toBe('★★★★★★★★☆☆ (8/10)');
  });
});

describe('a duration column', () => {
  it('shows h:mm:ss for the stored seconds and stores h:mm:ss typed', () => {
    const onChange = vi.fn();
    render(<I18nextProvider i18n={i18n}><FieldInput field={field({ code: 'rt_time', type: 'duration' })} value={3723} onChange={onChange} /></I18nextProvider>);
    const input = screen.getByTestId('reg-field-rt_time') as HTMLInputElement;
    expect(input.value).toBe('1:02:03');
    fireEvent.change(input, { target: { value: '2:00:00' } });
    expect(onChange).toHaveBeenCalledWith(7200);
  });
  it('formats and parses durations', () => {
    expect(fmtDuration(0)).toBe('0:00:00');
    expect(fmtDuration(3723)).toBe('1:02:03');
    expect(fmtDuration(90061)).toBe('25:01:01');
    expect(parseDuration('1:02:03')).toBe(3723);
    expect(parseDuration('90')).toBe(90);
    expect(parseDuration('1:60:00')).toBeNull();
    expect(parseDuration('soon')).toBeNull();
    expect(showValue(field({ code: 'rt_time', type: 'duration' }), 3723, 'en', t)).toBe('1:02:03');
  });
});
