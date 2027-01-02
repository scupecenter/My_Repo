import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePacSettings, useSavePacSettings } from '@/api/warehouse';
import { InlinePanel } from '@/components/InlinePanel';
import { registerErrorMessage } from '@/lib/registerErrors';
import { Select } from '@/components/ui/Select';

/** RG-ASB: where the CW PAC form takes its quantities; the server decides who may change it (admin right on the item master), with a reason, version and audit. */
export function PacQtySource() {
  const { t } = useTranslation();
  const q = usePacSettings();
  const save = useSavePacSettings();
  const [open, setOpen] = useState(false);
  const [src, setSrc] = useState<'as_built' | 'net'>('net');
  const cur = q.data;
  if (!cur) return null;
  return (
    <section className="card p-3" data-testid="pac-qty-source">
      <h2 className="mb-2 font-semibold">{t('ft.pac_source')}</h2>
      <p className="text-sm">{t(`ft.pac_source_${cur.qty_source}`)} <button type="button" className="btn ms-2" data-testid="pac-source-edit" onClick={() => { setSrc(cur.qty_source); setOpen(true); }}>{t('ft.pac_source_edit')}</button></p>
      {open && (
        <div className="mt-3">
          <InlinePanel testid="pac-source-panel" title={t('ft.pac_source')} onClose={() => setOpen(false)} busy={save.isPending}
            error={save.isError ? registerErrorMessage(t, save.error) : null}
            onSubmit={(reason) => save.mutate({ qty_source: src, version: cur.version, reason }, { onSuccess: () => setOpen(false) })}>
            <Select className="input" aria-label={t('ft.pac_source')} data-testid="pac-source-select" value={src} onChange={(e) => setSrc(e.target.value as 'as_built' | 'net')}>
              <option value="as_built">{t('ft.pac_opt_as_built')}</option><option value="net">{t('ft.pac_opt_net')}</option>
            </Select>
          </InlinePanel>
        </div>
      )}
    </section>
  );
}
