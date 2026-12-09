import '@/i18n';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { diffEntries, SettingChangePreview, showValue } from './SettingChangePreview';

/** E2 (batch 5, 0.15.9541): the preview of what a setting change does. */
describe('diffEntries', () => {
  it('lists the leaf fields that differ, nested, and stops at the cap', () => {
    const before = { a: 1, b: { c: 'x', d: true }, e: [1, 2] };
    const after = { a: 1, b: { c: 'y', d: true }, e: [1, 3], f: null };
    const rows = diffEntries(before, after);
    expect(rows.map((r) => r.path)).toEqual(['b.c', 'e', 'f']);
    expect(rows[0]).toMatchObject({ from: 'x', to: 'y' });
    expect(diffEntries({ a: 1 }, { a: 1 })).toEqual([]);
    expect(diffEntries({ a: 1 }, { a: 2, b: 2, c: 3, d: 4 }, 2)).toHaveLength(2);
  });

  it('formats values for one line', () => {
    expect(showValue(3)).toBe('3');
    expect(showValue('abc')).toBe('"abc"');
    expect(showValue(undefined)).toBe('—');
    expect(showValue({ long: 'x'.repeat(80) }).length).toBeLessThanOrEqual(60);
  });
});

describe('SettingChangePreview', () => {
  it('shows the changed fields, the where-used text and the when note, and nothing while unchanged', () => {
    const { rerender } = render(
      <SettingChangePreview id="sla/rules" before={{ days: 5 }} after={{ days: 7 }} />,
    );
    expect(screen.getByTestId('change-preview-sla-rules')).toBeInTheDocument();
    expect(screen.getByTestId('change-preview-sla-rules-row-days')).toHaveTextContent('days');
    expect(screen.getByTestId('change-preview-sla-rules-row-days')).toHaveTextContent('5');
    expect(screen.getByTestId('change-preview-sla-rules-row-days')).toHaveTextContent('7');
    expect(screen.getByTestId('change-preview-sla-rules-used')).toBeInTheDocument();
    expect(screen.getByTestId('change-preview-sla-rules-when')).toBeInTheDocument();
    rerender(<SettingChangePreview id="sla/rules" before={{ days: 5 }} after={{ days: 5 }} />);
    expect(screen.queryByTestId('change-preview-sla-rules')).not.toBeInTheDocument();
  });
});
