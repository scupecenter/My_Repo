import { useTranslation } from 'react-i18next';
import { useWhItems } from '@/api/warehouse';

/**
 * R-1: the Warehouse Item of a Contract Quantities line is picked from the active warehouse items (the primary item; variants are aliases), never typed. The stored value is the item
 * id, which is what the contract baseline (B1) and the reconciliation (B2) match on. A stored value that is no longer an item stays visible (marked) so a person can fix it.
 */
export function BoqItemSelect({ value, onChange, editable, invalid }: { value: unknown; onChange: (v: string | null) => void; editable: boolean; invalid?: boolean }) {
  const { t } = useTranslation();
  const q = useWhItems({ q: '', include_inactive: false });
  const items = q.data?.items ?? [];
  const cur = typeof value === 'string' ? value : '';
  const chosen = items.find((i) => i.id === cur);
  const label = (i: { code: string; name_en?: string }): string => `${i.code}${i.name_en ? ` ${i.name_en}` : ''}`;
  if (!editable) return <div className="font-semibold" data-testid="reg-view-warehouse_item_id">{chosen ? label(chosen) : cur ? t('boqItem.unknown') : '—'}</div>;
  return (
    <div data-testid="reg-boq-item-select">
      <select id="reg-field-warehouse_item_id" data-testid="reg-field-warehouse_item_id" className="input" aria-invalid={invalid || undefined} value={cur} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{t('boqItem.none')}</option>
        {items.map((i) => <option key={i.id} value={i.id}>{label(i)}</option>)}
        {cur && !chosen && !q.isLoading && <option value={cur}>{t('boqItem.unknown')}</option>}
      </select>
      <p className="text-sm text-mute">{t('boqItem.hint')}</p>
    </div>
  );
}
