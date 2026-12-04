import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import type { components } from '@/api/schema';
import { FieldInput } from './RegisterFields';

type RegisterField = components['schemas']['RegisterField'];

/** A derived number column reads back as type "computed": it is shown as text and never takes an input. */
const field = { code: 'pr_to_po', type: 'computed', label_en: 'PR to PO Days', label_ar: 'أيام من الطلب إلى الأمر' } as unknown as RegisterField;

describe('FieldInput computed type', () => {
  it('renders the derived value as read-only text, with no input control', async () => {
    renderApp(<FieldInput field={field} value={12} onChange={() => { throw new Error('must not edit'); }} />);
    const view = await screen.findByTestId('reg-view-pr_to_po');
    expect(view.tagName).toBe('SPAN');
    expect(document.querySelector('input, select, textarea')).toBeNull();
  });
});
