import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { RegisterField } from '@/api/types';
import { renderApp, signIn } from '@/test/utils';
import { FieldInput } from './RegisterFields';

const field = { code: 'remark', label_en: 'Remark', type: 'text', format: 'note' } as unknown as RegisterField;
const Host = ({ f }: { f: RegisterField }) => { const [v, setV] = useState(''); return <FieldInput field={f} value={v} onChange={(x) => setV(String(x))} />; };

describe('E12 note field', () => {
  it('is a long text box, offers people after "@" and writes their ID token', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Host f={field} />);
    const box = screen.getByTestId('reg-field-remark');
    expect(box.tagName).toBe('TEXTAREA');
    await u.type(box, 'please check @de');
    await u.click(await screen.findByTestId('reg-field-remark-opt-1204'));
    expect(box).toHaveValue('please check @1204 ');
    expect(screen.queryByTestId('reg-field-remark-mentions')).toBeNull();
  });

  it('a plain text field stays a one-line input', async () => {
    await signIn('pm');
    renderApp(<Host f={{ ...field, format: undefined } as RegisterField} />);
    expect(screen.getByTestId('reg-field-remark').tagName).toBe('INPUT');
  });
});
