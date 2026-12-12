import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterField } from '@/api/types';
import { FormDialog } from './FormDialog';
import { FieldInput, fieldLabel } from './RegisterFields';


/**
 * Bulk edit on a register: one field, one value, applied to every selected record through the same edit path as the drawer (If-Match, field rules,
 * locks). The caller runs the loop and reports who was refused, like the bulk lock and void.
 */
export function BulkSetFieldDialog({ open, count, fields, onClose, onApply }: { open: boolean; count: number; fields: RegisterField[]; onClose: () => void; onApply: (code: string, value: unknown) => void }) {
  const { t, i18n } = useTranslation();
  const [code, setCode] = useState('');
  const [value, setValue] = useState<unknown>('');
  const field = fields.find((f) => f.code === code);
  return (
    <FormDialog open={open} onClose={onClose} title={t('registers.bulk_set_title', { count })} testid="bulk-set" description={t('registers.bulk_set_hint')} withReason={false} disabled={!field}
      submitLabel={t('registers.bulk_set_apply', { count })} ids={{ dialog: 'bulk-set-dialog', submit: 'bulk-set-apply' }} onSubmit={() => field && onApply(field.code, value === '' ? null : value)}>
      <label htmlFor="bulk-set-field" className="text-sm font-semibold">{t('registers.bulk_set_field')}</label>
      <select id="bulk-set-field" data-testid="bulk-set-field" className="input" value={code} onChange={(e) => { setCode(e.target.value); setValue(''); }}>
        <option value="">{t('registers.bulk_set_pick')}</option>
        {fields.map((f) => <option key={f.code} value={f.code}>{fieldLabel(f, i18n.language)}</option>)}
      </select>
      {field && <div data-testid="bulk-set-value"><FieldInput field={field} value={value} onChange={setValue} /></div>}
    </FormDialog>
  );
}
