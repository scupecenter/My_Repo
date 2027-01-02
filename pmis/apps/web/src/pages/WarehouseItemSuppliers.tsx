import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRmaSuppliers } from '@/api/warehouseLogistics';
import { useItemSuppliers, useSaveItemSupplier, type ItemSupplierState } from '@/api/warehouseSuppliers';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

/** The suppliers of one item (WH-10, contract 0.15.1541): the list with the preferred one first, and one form to list, prefer or remove a supplier with a reason. */
export function ItemSuppliersDialog({ item, onClose }: { item: { id: string; code: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const cur = useItemSuppliers(item.id);
  const parties = useRmaSuppliers();
  const save = useSaveItemSupplier();
  const [party, setParty] = useState('');
  const [state, setState] = useState<ItemSupplierState>('listed');
  const [err, setErr] = useState<string | null>(null);
  return (
    <FormDialog open onClose={onClose} testid="wh-sup-dialog" title={t('wh.sup_title', { item: item.code })} busy={save.isPending} error={err} disabled={!party}
      onSubmit={(reason) => save.mutate({ item_id: item.id, party_id: party, state, reason }, { onSuccess: () => { toast(t('wh.sup_saved'), 'ok'); setParty(''); setErr(null); }, onError: (e) => setErr(errText(e, t)) })}>
      <ul className="space-y-1 text-sm" data-testid="wh-sup-list">
        {(cur.data?.items ?? []).map((s) => (
          <li key={s.supplier_party_id} data-testid={`wh-sup-${s.supplier}`}>{s.supplier}{s.is_preferred && <span className="chip ms-2 bg-doneBg font-normal text-doneInk" title={t('wh.sup_preferred_hint')}>{t('wh.sup_preferred')}</span>}{!s.is_active && <span className="chip ms-2 bg-waitBg font-normal text-waitInk">{t('wh.inactive')}</span>}</li>
        ))}
        {cur.isSuccess && !cur.data.items.length && <li className="text-mute" data-testid="wh-sup-empty">{t('wh.sup_empty')}</li>}
      </ul>
      <label className="block text-sm font-semibold">{t('wh.sup_party')}
        <Select className="input mt-1 font-normal" data-testid="wh-sup-party" value={party} onChange={(e) => setParty(e.target.value)}>
          <option value="" />{(parties.data?.items ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          {(cur.data?.items ?? []).filter((s) => !(parties.data?.items ?? []).some((p) => p.id === s.supplier_party_id)).map((s) => <option key={s.supplier_party_id} value={s.supplier_party_id}>{s.supplier}</option>)}
        </Select></label>
      <label className="block text-sm font-semibold" title={t('wh.sup_state_hint')}>{t('wh.sup_state')}
        <Select className="input mt-1 font-normal" data-testid="wh-sup-state" value={state} onChange={(e) => setState(e.target.value as ItemSupplierState)}>
          {(['listed', 'preferred', 'removed'] as const).map((x) => <option key={x} value={x}>{t(`wh.sup_s_${x}`)}</option>)}
        </Select></label>
    </FormDialog>
  );
}
