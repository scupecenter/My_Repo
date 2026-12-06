import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const App = () => <Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>;

describe('Similar-record warning while typing (1106)', () => {
  it('lists records that match what is typed in the main text field of a new record', async () => {
    await signIn('pm');
    const defs = (await api.get<{ items: RegisterDefinition[] }>('/registers')).items;
    const def = defs.find((d) => d.register_key === 'procurement')!;
    const field = def.fields.find((x) => x.type === 'text' && x.in_list && !x.read_only)!;
    const recs = (await api.get<{ items: RegisterRecord[] }>('/registers/procurement/records', { query: { limit: 50 } })).items;
    const rec = recs.find((r) => String(r.data[field.code] ?? '').length >= 4)!;
    renderApp(<App />, { route: '/registers/procurement?record=new' });
    const u = userEvent.setup();
    const input = await screen.findByTestId(`reg-field-${field.code}`);
    await u.type(input, String(rec.data[field.code]));
    expect(await screen.findByTestId('reg-similar', undefined, { timeout: 4000 })).toBeInTheDocument();
  }, 20_000);
});
