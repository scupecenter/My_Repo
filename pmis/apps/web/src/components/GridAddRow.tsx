import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterField } from '@/api/types';
import { INLINE_TYPES } from './GridCellEditor';
import { FieldInput } from './RegisterFields';
import { Tip } from './Tip';
import type { GridColumn } from './RegisterGrid';

/**
 * The add row at the foot of the register grid: one input for each simple field the grid shows (text, number, date, list), and an Add button. The
 * record goes through the normal create, so the server decides who may create and which fields are required; a refusal is shown and the typed values stay.
 */
export function GridAddRow({ columns, fields, onAdd }: { columns: GridColumn[]; fields: RegisterField[]; onAdd: (data: Record<string, unknown>) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [data, setData] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const filled = Object.values(data).some((v) => v !== undefined && v !== null && v !== '');
  const add = async () => {
    if (!filled || busy) return;
    setBusy(true);
    const ok = await onAdd(Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== null && v !== '')));
    setBusy(false);
    if (ok) setData({});
  };
  return (
    <tr data-testid="reg-grid-add-row" className="border-t border-line bg-card2" onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); void add(); } }}>
      <td className="px-2 py-2 text-end">
        <Tip text={t('registers.grid_add')}>
          <button type="button" className="btn px-2 py-1" data-testid="reg-grid-add" aria-label={t('registers.grid_add')} disabled={!filled || busy} onClick={() => void add()}><Plus size={14} aria-hidden /></button>
        </Tip>
      </td>
      {columns.map((c) => {
        const f = c.id.startsWith('f:') ? fields.find((x) => `f:${x.code}` === c.id) : undefined;
        const ok = !!f && INLINE_TYPES.includes(f.type) && !f.read_only;
        return (
          <td key={c.id} data-col={c.id} className="min-w-0 px-2 py-1 align-middle">
            {ok && f ? <FieldInput field={f} value={data[f.code]} onChange={(v) => setData((d) => ({ ...d, [f.code]: v }))} disabled={busy} /> : null}
          </td>
        );
      })}
    </tr>
  );
}
