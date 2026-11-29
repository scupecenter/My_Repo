import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterField, RegisterRecord } from '@/api/types';
import { BulkEditFlow, type BulkFlowField } from '@/components/BulkEditFlow';
import { FieldInput, fieldLabel } from '@/components/RegisterFields';
import { registerErrorMessage } from '@/lib/registerErrors';

const REASONS = ['no_edit', 'locked', 'unchanged', 'already_empty'];
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Bulk edit on a register, on the shared bulk-edit flow: one field, one value (or clear it), each record saved through the same edit path as the drawer
 * (If-Match, field rules, locks). The records the person may not edit or that are locked are skipped before anything is sent; the server still decides each one.
 */
export function RegisterBulkEdit({ fields, records, admin, save, onClose }: {
  fields: RegisterField[]; records: RegisterRecord[]; admin: boolean;
  save: (record: RegisterRecord, code: string, value: unknown) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const idOf = (r: RegisterRecord) => r.site_code ?? r.id.slice(0, 8);
  const flowFields: BulkFlowField[] = useMemo(() => fields.map((f) => ({
    id: f.code, label: fieldLabel(f, i18n.language), kind: 'text' as const,
    input: (value, onChange) => <FieldInput field={f} value={value} onChange={onChange} />,
  })), [fields, i18n.language]);
  const fieldOf = (f: BulkFlowField) => fields.find((x) => x.code === f.id)!;
  const plan = (f: BulkFlowField, value: unknown) => {
    const fc = fieldOf(f);
    const out = { change: [] as string[], skipped: [] as { id: string; reason: string }[] };
    for (const r of records) {
      const id = idOf(r);
      if (!r.allowed_actions?.includes('edit')) out.skipped.push({ id, reason: 'no_edit' });
      else if (!admin && (fc.locked || r.locked)) out.skipped.push({ id, reason: 'locked' });
      else if (value === null && (r.data[fc.code] ?? '') === '') out.skipped.push({ id, reason: 'already_empty' });
      else if (value !== null && same(r.data[fc.code], value)) out.skipped.push({ id, reason: 'unchanged' });
      else out.change.push(id);
    }
    return out;
  };
  return (
    <BulkEditFlow
      title={t('registers.bulk_set_title', { count: records.length })} rights={t('registers.bulk_set_hint')} noFields={t('registers.bulk_no_fields')}
      preview={(change, skipped) => t('registers.bulk_preview', { change, skipped })} clearNote={t('registers.bulk_clear_note')}
      fields={flowFields} plan={plan} skipReasons={REASONS} skipLabel={(r, count) => t(`registers.bulk_skip_${r}`, { count })}
      run={async (f, value, ids) => {
        const keep = new Set(ids);
        const out = [];
        for (const r of records.filter((x) => keep.has(idOf(x)))) {
          try { await save(r, f.id, value); out.push({ id: idOf(r) }); } catch (e) { out.push({ id: idOf(r), error: registerErrorMessage(t, e) }); }
        }
        return out;
      }}
      onClose={() => onClose()} />
  );
}
