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
import { FIELD_CHECKIN_SEED, type FieldCheckinSettings } from '@/lib/fieldCheckin';
import { FieldErr } from './Calendar';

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
  const ci: FieldCheckinSettings = { ...FIELD_CHECKIN_SEED, ...((saved as { field_checkin?: Partial<FieldCheckinSettings> }).field_checkin ?? v.checkin ?? {}) };
  const setCi = (patch: Partial<FieldCheckinSettings>) => setF({ ...v, checkin: { ...ci, ...patch } });
  const CI_BOOLS = ['checkin_enabled', 'require_inside_geofence', 'allow_outside_override_with_reason', 'signoff_required', 'require_customer_company', 'require_customer_role', 'require_typed_signature', 'require_consent', 'completion_requires_checkin', 'completion_requires_signoff'] as const;
  const CI_NUMS: { key: 'geofence_radius_m' | 'max_gps_accuracy_m' | 'max_gps_age_seconds' | 'max_event_age_days'; min: number; max: number }[] = [
    { key: 'geofence_radius_m', min: 50, max: 5000 }, { key: 'max_gps_accuracy_m', min: 5, max: 1000 }, { key: 'max_gps_age_seconds', min: 30, max: 3600 }, { key: 'max_event_age_days', min: 1, max: 30 },
  ];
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
      <section className="card space-y-3 p-4" data-testid="fps-checkin">
        <h2 className="font-bold">{t('fps.ci_title')}</h2>
        {CI_BOOLS.map((key) => (
          <label key={key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid={`fps-ci-${key}`} checked={ci[key]} onChange={(e) => setCi({ [key]: e.target.checked })} />
            {t(`fps.ci_${key}`)}
          </label>
        ))}
        {CI_NUMS.map((n) => (
          <label key={n.key} className="block text-sm">
            <span className="font-semibold">{t(`fps.ci_${n.key}`)}</span>
            <input type="number" className="input mt-1 w-32" disabled={!can} min={n.min} max={n.max} data-testid={`fps-ci-${n.key}`} value={ci[n.key]}
              onChange={(e) => setCi({ [n.key]: Number(e.target.value) })} />
            <span className="ms-2 text-xs text-mute">{n.min} – {n.max}</span>
            <FieldErr errs={errs} path={`/sections/field_pwa/checkin/${n.key}`} />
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
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, field_pwa: (({ checkin: _c, ...rest }) => rest)(v), field_checkin: ci, field_registers: { keys } } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); setFk(null); } })} />
      )}
    </div>
  );
}
