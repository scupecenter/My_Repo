import { useState } from 'react';
import { QueryFallback } from '@/components/States';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useRegisterDefs } from '@/api/registers';
import { entrySupported } from '@/lib/fieldRegisters';
import { FIELD_PWA_SEED, type UiFieldPwa } from '@/api/fieldPwa';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';
import { Tip } from '@/components/Tip';

const NUMS: { key: 'cache_hours' | 'max_queue' | 'max_photo_mb' | 'sync_seconds'; min: number; max: number }[] = [
  { key: 'cache_hours', min: 1, max: 168 }, { key: 'max_queue', min: 5, max: 200 }, { key: 'max_photo_mb', min: 1, max: 25 }, { key: 'sync_seconds', min: 15, max: 600 },
];

/**
 * Administration > Settings > Screens > Field mode: the switch of the narrow offline screen of the site teams (off by default) and its four limits.
 * Saved with a reason, If-Match and an audit row, like the other interface features (ui.features, section field_pwa).
 */
export function FieldPwaSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiFieldPwa | null>(null);
  const [fk, setFk] = useState<string[] | null>(null);
  const defs = useRegisterDefs();
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="fps-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const saved = q.data.sections as Partial<UiFeatures>;
  const v: UiFieldPwa = f ?? { ...FIELD_PWA_SEED, ...saved.field_pwa };
  const keys = fk ?? saved.field_registers?.keys ?? [];
  const dirty = !!f || fk !== null;
  return (
    <div className="space-y-4" data-testid="page-fps">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('fps.title')}</h2><p className="text-sm text-mute">{t('fps.note')}</p></div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="fps-enabled" checked={v.enabled} onChange={(e) => setF({ ...v, enabled: e.target.checked })} />
          {t('fps.enabled')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="fps-show-distance" checked={v.show_distance !== false} onChange={(e) => setF({ ...v, show_distance: e.target.checked })} />
          {t('fps.show_distance')}
        </label>
        <Tip text={t('fps.q_equipment_custody_hint')}>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid="fps-q-equipment-custody" checked={(v.queue_kinds ?? []).includes('equipment_custody')}
              onChange={(e) => setF({ ...v, queue_kinds: e.target.checked ? [...new Set([...(v.queue_kinds ?? []), 'equipment_custody'])] : (v.queue_kinds ?? []).filter((k) => k !== 'equipment_custody') })} />
            {t('fps.q_equipment_custody')}
          </label>
        </Tip>
        <Tip text={t('fps.q_po_receipt_hint')}>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid="fps-q-po-receipt" checked={(v.queue_kinds ?? []).includes('po_receipt')}
              onChange={(e) => setF({ ...v, queue_kinds: e.target.checked ? [...new Set([...(v.queue_kinds ?? []), 'po_receipt'])] : (v.queue_kinds ?? []).filter((k) => k !== 'po_receipt') })} />
            {t('fps.q_po_receipt')}
          </label>
        </Tip>
        <Tip text={t('fps.q_comment_hint')}>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid="fps-q-comment" checked={(v.queue_kinds ?? []).includes('comment')}
              onChange={(e) => setF({ ...v, queue_kinds: e.target.checked ? [...new Set([...(v.queue_kinds ?? []), 'comment'])] : (v.queue_kinds ?? []).filter((k) => k !== 'comment') })} />
            {t('fps.q_comment')}
          </label>
        </Tip>
        <Tip text={t('fps.q_snag_status_hint')}>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid="fps-q-snag-status" checked={(v.queue_kinds ?? []).includes('snag_status')}
              onChange={(e) => setF({ ...v, queue_kinds: e.target.checked ? [...new Set([...(v.queue_kinds ?? []), 'snag_status'])] : (v.queue_kinds ?? []).filter((k) => k !== 'snag_status') })} />
            {t('fps.q_snag_status')}
          </label>
        </Tip>
        <Tip text={t('fps.q_checklist_hint')}>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid="fps-q-checklist-tick" checked={(v.queue_kinds ?? []).includes('checklist_tick')}
              onChange={(e) => setF({ ...v, queue_kinds: e.target.checked ? [...new Set([...(v.queue_kinds ?? []), 'checklist_tick'])] : (v.queue_kinds ?? []).filter((k) => k !== 'checklist_tick') })} />
            {t('fps.q_checklist_tick')}
          </label>
        </Tip>
        <FieldErr errs={errs} path="/sections/field_pwa/queue_kinds" />
        <label className="block text-sm">
          <span className="font-semibold">{t('fps.distance_unit')}</span>
          <select className="input mt-1 w-40" disabled={!can} data-testid="fps-distance-unit" value={v.distance_unit ?? 'km'} onChange={(e) => setF({ ...v, distance_unit: e.target.value === 'mi' ? 'mi' : 'km' })}>
            <option value="km">{t('fps.unit_km')}</option>
            <option value="mi">{t('fps.unit_mi')}</option>
          </select>
          <FieldErr errs={errs} path="/sections/field_pwa/distance_unit" />
        </label>
        {NUMS.map((n) => (
          <label key={n.key} className="block text-sm">
            <span className="font-semibold">{t(`fps.${n.key}`)}</span>
            <input type="number" className="input mt-1 w-32" disabled={!can} min={n.min} max={n.max} data-testid={`fps-${n.key}`} value={v[n.key]}
              onChange={(e) => setF({ ...v, [n.key]: Number(e.target.value) })} />
            <span className="ms-2 text-xs text-mute">{n.min} – {n.max}</span>
            <FieldErr errs={errs} path={`/sections/field_pwa/${n.key}`} />
          </label>
        ))}
      </section>
      <section className="card space-y-2 p-4" data-testid="fps-registers">
        <div><h2 className="font-bold">{t('fps.registers')}</h2><p className="text-sm text-mute">{t('fps.registers_note')}</p></div>
        {defs.data && defs.data.length === 0 && <p className="text-sm text-mute">{t('fps.registers_none')}</p>}
        {(defs.data ?? []).map((d) => {
          const ok = entrySupported(d);
          return (
            <label key={d.register_key} className="flex items-center gap-2 text-sm">
              <input type="checkbox" disabled={!can || !ok} data-testid={`fps-reg-${d.register_key}`} checked={keys.includes(d.register_key)}
                onChange={(e) => setFk(e.target.checked ? [...keys, d.register_key].slice(0, 20) : keys.filter((k) => k !== d.register_key))} />
              {(i18n.language === 'ar' && d.name_ar) || d.name_en}{!ok && <span className="text-xs text-mute"> ({t('fps.reg_online_only')})</span>}
            </label>
          );
        })}
        <FieldErr errs={errs} path="/sections/field_registers/keys" />
      </section>
      {q.data.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="fps-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="fps-discard" disabled={!dirty} onClick={() => { setF(null); setFk(null); }}>{t('common.cancel')}</button>

        </div>
      ) : <p className="text-sm text-mute" data-testid="fps-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="fps-dialog" title={t('fps.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, field_pwa: v, field_registers: { keys } }, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); setFk(null); } })} />

      )}
    </div>
  );
}
