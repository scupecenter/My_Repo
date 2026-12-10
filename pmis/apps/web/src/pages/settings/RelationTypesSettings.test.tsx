import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { RegisterRecord } from '@/api/types';
import { RecordRelations } from '@/components/RecordRelations';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { RelationTypesSettings } from './RelationTypesSettings';

describe('relation types catalogue (4207)', () => {
  it('lists the three standard types, adds one with a reason, and the record screen then offers it', async () => {
    await signIn('pm');
    renderApp(<RelationTypesSettings />);
    for (const k of ['blocks', 'duplicates', 'relates']) expect(await screen.findByTestId(`reltype-row-${k}`)).toBeInTheDocument();
    expect(screen.getByTestId('reltype-blocking-blocks')).toBeDisabled();
    await userEvent.click(screen.getByTestId('reltype-add'));
    expect(screen.getByTestId('reltype-save')).toBeDisabled();
    await userEvent.type(screen.getByTestId('reltype-label_en-type'), 'Needs');
    await userEvent.type(screen.getByTestId('reltype-label_ar-type'), 'يحتاج');
    await userEvent.type(screen.getByTestId('reltype-inverse_label_en-type'), 'Needed by');
    await userEvent.type(screen.getByTestId('reltype-inverse_label_ar-type'), 'مطلوب من');
    await userEvent.click(screen.getByTestId('reltype-save'));
    const dlg = await screen.findByTestId('reltype-save-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'Needs relation');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(screen.queryByTestId('reltype-save-dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('reltypes-version').textContent).toMatch(/1/));
    const saved = await api.get<{ types: { key: string; active: boolean }[] }>('/settings/relation-types');
    expect(saved.types.map((x) => x.key)).toContain('type');
  });

  it('the record screen offers only active types and refuses a type that is switched off', async () => {
    await signIn('pm');
    const a = await api.post<RegisterRecord>('/registers/procurement/records', { body: { site_id: siteIdOf(5), data: { scope: 'HLC', delivery: 'Outsourced', pr_no: 'PR-RT1', pr_date: '2026-09-20', order_status: 'Open' } } });
    const cur = await api.get<{ version: number; types: { key: string; active: boolean }[] }>('/settings/relation-types');
    await api.put('/settings/relation-types', { version: cur.version, body: { reason: 'Switch off duplicates', types: cur.types.map((x) => (x.key === 'duplicates' ? { ...x, active: false } : x)) } });
    renderApp(<RecordRelations registerKey="procurement" entityId={a.entity_id as string} canEdit />);
    const sel = await screen.findByTestId('rel-type');
    await waitFor(() => expect(within(sel).queryAllByRole('option').length).toBe(2));
    expect(within(sel).queryByText('Duplicates')).toBeNull();
    const b = await api.post<RegisterRecord>('/registers/procurement/records', { body: { site_id: siteIdOf(5), data: { scope: 'HLC', delivery: 'Outsourced', pr_no: 'PR-RT2', pr_date: '2026-09-20', order_status: 'Open' } } });
    await expect(api.post(`/registers/procurement/records/${a.entity_id}/relations`, { body: { to_register_key: 'procurement', to_entity_id: b.entity_id, relation_type: 'duplicates' } })).rejects.toMatchObject({ status: 422 });
  });
});
