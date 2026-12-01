import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { SettingsRoutes } from '@/pages/settings/Settings';
import { renderApp, signIn } from '@/test/utils';
import { recordTable, registerFormatCols } from '@/lib/tableCatalogue';
import '@/pages/logs/AuditLog';
import '@/pages/MyWork';
import '@/components/TaskGrid';
import '@/pages/library/Archive';
import '@/pages/DailyPlan';

/** TA-8 follow-up: the Settings editor of the default rules lists the tables of the catalogue (fixed keys, recorded keys, registers) and saves a default. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/tables' });

describe('table formatting editor in Settings', () => {
  beforeEach(() => { localStorage.clear(); });

  it('lists a table registered at module load, a recorded table and a register, and saves a default for the chosen one', async () => {
    await signIn('pm');
    recordTable('demo-run-time', [{ id: 'qty', label: 'Qty', kind: 'number' }]);
    open();
    const sel = (await screen.findByTestId('fmt-editor-table')) as HTMLSelectElement;
    await waitFor(() => expect(within(sel).getAllByRole('option').length).toBeGreaterThan(3));
    const values = Array.from(sel.options).map((o) => o.value);
    for (const k of ['audit-log', 'my-work', 'task-grid', 'library-archive-set', 'daily-plan-progress']) expect(values).toContain(k);
    expect(values).toContain('demo-run-time');
    expect(values.some((v) => v.startsWith('register-'))).toBe(true);
    expect(screen.getByTestId('fmt-editor-note')).toBeInTheDocument();
    fireEvent.change(sel, { target: { value: 'demo-run-time' } });
    fireEvent.change(await screen.findByTestId('fmt-editor-rules-value'), { target: { value: '10' } });
    fireEvent.click(screen.getByTestId('fmt-editor-rules-add'));
    fireEvent.click(await screen.findByTestId('fmt-editor-save'));
    fireEvent.change(await screen.findByTestId('fmt-editor-dialog-reason'), { target: { value: 'Default for the demo table' } });
    fireEvent.click(screen.getByTestId('fmt-editor-dialog-submit'));
    await waitFor(async () => {
      const cur = await api.get<{ sections: { table_format: { tables: Record<string, { col: string }[]> } } }>('/settings/ui-features');
      expect(cur.sections.table_format.tables['demo-run-time']?.[0]?.col).toBe('qty');
    });
  });

  it('the register columns come from the same function the register list uses', () => {
    const cols = registerFormatCols([
      { code: 'a', type: 'number', in_list: true, label_en: 'A' }, { code: 'b', type: 'date', in_list: true, label_en: 'B' }, { code: 'c', type: 'text', in_list: false, label_en: 'C' },
    ] as never, 'en');
    expect(cols.map((c) => [c.id, c.kind])).toEqual([['f:a', 'number'], ['f:b', 'date']]);
  });
});
