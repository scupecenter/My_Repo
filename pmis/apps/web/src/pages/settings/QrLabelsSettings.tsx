import { QrCode } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQrLabelsSettings, useSaveQrLabelsSettings, type QrEntityType, type QrLabelSize, type QrLabelsView } from '@/api/qrLabels';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const ENTITIES: QrEntityType[] = ['site', 'warehouse_lot', 'warehouse_serial', 'tools_equipment', 'vehicle', 'as_built', 'deliverables'];
const SIZES: QrLabelSize[] = ['small', 'medium', 'large', 'thermal_58', 'thermal_80'];

/**
 * Settings, Registers, QR labels (99968): the switch (off by default), the entity kinds,
 * the label size, the name on the label and the offline scan cache. Only a System Admin
 * changes it, with a reason and a step-up, and the change is audited. Price and sensitive
 * fields are never printed, whatever is chosen here.
 */
export function QrLabelsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useQrLabelsSettings();
  const save = useSaveQrLabelsSettings();
  const [draft, setDraft] = useState<QrLabelsView | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="qr-settings-loading" />;
  const cur = q.data;
  const v: QrLabelsView = draft ?? {
    enabled: cur.enabled, entities: cur.entities, label_size: cur.label_size,
    include_name: cur.include_name, allow_offline_scan_cache: cur.allow_offline_scan_cache,
  };
  const dirty = JSON.stringify(v) !== JSON.stringify({
    enabled: cur.enabled, entities: cur.entities, label_size: cur.label_size,
    include_name: cur.include_name, allow_offline_scan_cache: cur.allow_offline_scan_cache,
  });
  const set = (patch: Partial<QrLabelsView>) => setDraft({ ...v, ...patch });
  const toggleEntity = (e: QrEntityType, on: boolean) =>
    set({ entities: on ? [...v.entities, e] : v.entities.filter((x) => x !== e) });

  return (
    <section className="card space-y-4 p-4" data-testid="page-qr-labels-settings">
      <UnsavedGuard scope="settings" dirty={dirty} label={t('ui.guard_settings')} />
      <div>
        <h2 className="flex items-center gap-2 font-bold"><QrCode size={16} aria-hidden />{t('qr.settings_title')}</h2>
        <p className="text-sm text-mute">{t('qr.settings_note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm" title={t('qr.enabled_hint')}>
        <input type="checkbox" className="mt-1" data-testid="qr-enabled" checked={v.enabled} title={t('qr.enabled_hint')}
          onChange={(e) => set({ enabled: e.target.checked })} />
        <span>
          <span className="font-semibold">{t('qr.enabled')}</span>
          <span className="block text-xs text-mute">{t('qr.enabled_note')}</span>
        </span>
      </label>
      <fieldset className="space-y-1">
        <legend className="text-sm font-semibold">{t('qr.entities')}</legend>
        {ENTITIES.map((e) => (
          <label key={e} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`qr-entity-${e}`} checked={v.entities.includes(e)}
              onChange={(ev) => toggleEntity(e, ev.target.checked)} />
            {t(`qr.entity.${e}`)}
          </label>
        ))}
      </fieldset>
      <label className="block text-sm">
        <span className="font-semibold">{t('qr.label_size')}</span>
        <select className="input ms-2" data-testid="qr-label-size" value={v.label_size}
          onChange={(e) => set({ label_size: e.target.value as QrLabelSize })}>
          {SIZES.map((s) => <option key={s} value={s}>{t(`qr.size.${s}`)}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="qr-include-name" checked={v.include_name}
          onChange={(e) => set({ include_name: e.target.checked })} />
        {t('qr.include_name')}
      </label>
      <label className="flex items-center gap-2 text-sm" title={t('qr.offline_hint')}>
        <input type="checkbox" data-testid="qr-offline-cache" checked={v.allow_offline_scan_cache} title={t('qr.offline_hint')}
          onChange={(e) => set({ allow_offline_scan_cache: e.target.checked })} />
        {t('qr.allow_offline_scan_cache')}
      </label>
      <p className="text-xs text-mute" data-testid="qr-updated">
        {cur.updated_by && cur.updated_at
          ? t('seclocks.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') })
          : t('qr.never')}
      </p>
      <button className="btn btn-accent" data-testid="qr-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="qr-dialog" title={t('qr.settings_title')}
          busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ ...v, version: cur.version, reason }, {
            onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); },
          })}>
          <p className="text-sm text-mute" data-testid="qr-confirm">{t('qr.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
