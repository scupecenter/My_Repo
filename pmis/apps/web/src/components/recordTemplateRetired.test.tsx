import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { RegisterDefinition } from '@/api/types';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RecordTemplateBar } from './RecordTemplateBar';

// Links and relations gap 25: a template that holds a value of a retired field says so when it is used.
describe('record template with a retired field', () => {
  it('tells the person which fields of the template fill nothing', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/record-templates`, () => HttpResponse.json({ items: [
      { id: 'a0000000-0000-4000-8000-0000000000c1', register_key: 'procurement', name: 'Old weekly', record_type: null, data: { remark: 'x', old_field: 'y' }, retired_keys: ['old_field'], created_at: '2026-12-01T00:00:00Z' },
    ] })));
    const applied: Record<string, unknown>[] = [];
    const def = { register_key: 'procurement', fields: [] } as unknown as RegisterDefinition;
    renderApp(<RecordTemplateBar def={def} record={null} onApply={(d) => applied.push(d)} />);
    const sel = await screen.findByTestId('start-from-select');
    await screen.findByRole('option', { name: 'Old weekly' });
    await userEvent.setup().selectOptions(sel, 't:a0000000-0000-4000-8000-0000000000c1');
    expect(applied).toEqual([{ remark: 'x', old_field: 'y' }]);
    expect(await screen.findByText(/retired and fill nothing: old_field/)).toBeInTheDocument();
  });
});
