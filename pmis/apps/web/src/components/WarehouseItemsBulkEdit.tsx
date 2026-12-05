import { useTranslation } from 'react-i18next';
import { BulkEditFlow, type BulkFlowField } from '@/components/BulkEditFlow';
import { registerErrorMessage } from '@/lib/registerErrors';

type Item = { id: string; code: string; uom?: string | null; category?: string | null; serial_tracked?: boolean; is_active: boolean };
const REASONS = ['inactive', 'unchanged', 'already_empty'];

/**
 * Bulk edit of one field (unit, category, serial tracking) for the selected warehouse items, on the shared bulk-edit flow. Each item is saved by the same call as
 * the Edit form (PATCH /warehouse/items/{id} with its version and a reason), so rights, entity locks and column locks stay with the server.
 */
export function WarehouseItemsBulkEdit({ items, save, onClose }: {
  items: Item[];
  save: (item: Item, body: Record<string, unknown>) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fields: BulkFlowField[] = [
    { id: 'uom', label: t('wh.uom'), kind: 'text' },
    { id: 'category', label: t('wh.category'), kind: 'text' },
    { id: 'serial_tracked', label: t('wh.serial'), kind: 'boolean' },
  ];
  const plan = (f: BulkFlowField, value: unknown) => {
    const out = { change: [] as string[], skipped: [] as { id: string; reason: string }[] };
    for (const x of items) {
      const cur = (x as unknown as Record<string, unknown>)[f.id] ?? null;
      if (!x.is_active) out.skipped.push({ id: x.code, reason: 'inactive' });
      else if (value === null && (cur === null || cur === '')) out.skipped.push({ id: x.code, reason: 'already_empty' });
      else if (value !== null && cur === value) out.skipped.push({ id: x.code, reason: 'unchanged' });
      else out.change.push(x.code);
    }
    return out;
  };
  return (
    <BulkEditFlow
      testid="wh-bulk-edit"
      title={t('wh.bulk_title', { count: items.length })} rights={t('wh.bulk_rights')} noFields={t('wh.bulk_no_fields')}
      preview={(change, skipped) => t('wh.bulk_preview', { change, skipped })} clearNote={t('wh.bulk_clear_note')}
      fields={fields} plan={plan} skipReasons={REASONS} skipLabel={(r, count) => t(`wh.bulk_skip_${r}`, { count })}
      run={async (f, value, ids) => {
        const keep = new Set(ids), out = [];
        for (const x of items.filter((i) => keep.has(i.code))) {
          try { await save(x, { [f.id]: value, reason: t('wh.bulk_reason', { field: f.label }) }); out.push({ id: x.code }); } catch (e) { out.push({ id: x.code, error: registerErrorMessage(t, e) }); }
        }
        return out;
      }}
      onClose={() => onClose()} />
  );
}
