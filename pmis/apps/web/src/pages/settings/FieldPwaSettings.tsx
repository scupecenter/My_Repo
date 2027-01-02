import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { QueryFallback } from '@/components/States';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useRegisterDefs } from '@/api/registers';
import { entrySupported } from '@/lib/fieldRegisters';
import { FIELD_PWA_SEED, type UiFieldPwa } from '@/api/fieldPwa';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldAria } from '@/lib/fields';
import { FieldErr } from './Calendar';
import { Select } from '@/components/ui/Select';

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
        <SaveModelNote model="button" />
        <SwitchRow label={t('fps.enabled')} checked={v.enabled} disabled={!can} testid="fps-enabled" def={FIELD_PWA_SEED.enabled} onChange={(on) => setF({ ...v, enabled: on })} />
        <SwitchRow label={t('fps.show_distance')} checked={v.show_distance !== false} disabled={!can} testid="fps-show-distance" def={FIELD_PWA_SEED.show_distance !== false} onChange={(on) => setF({ ...v, show_distance: on })} />
        <label className="block text-sm">
          <span className="font-semibold">{t('fps.distance_unit')}</span>
          <Select className="input mt-1 w-40" disabled={!can} data-testid="fps-distance-unit" value={v.distance_unit ?? 'km'} onChange={(e) => setF({ ...v, distance_unit: e.target.value === 'mi' ? 'mi' : 'km' })} {...fieldAria(errs, '/sections/field_pwa/distance_unit')}>
            <option value="km">{t('fps.unit_km')}</option>
            <option value="mi">{t('fps.unit_mi')}</option>
          </Select>
          <FieldErr errs={errs} path="/sections/field_pwa/distance_unit" />
        </label>
        {NUMS.map((n) => (
          <label key={n.key} className="block text-sm">
            <span className="font-semibold">{t(`fps.${n.key}`)}</span>
            <input type="number" className="input mt-1 w-32" disabled={!can} min={n.min} max={n.max} data-testid={`fps-${n.key}`} value={v[n.key]}
              onChange={(e) => setF({ ...v, [n.key]: Number(e.target.value) })}  {...fieldAria(errs, `/sections/field_pwa/${n.key}`)}/>
            <span className="ms-2 text-xs text-mute">{n.min} – {n.max}</span>
            <FieldErr errs={errs} path={`/sections/field_pwa/${n.key}`} />
          </label>
        ))}
      </section>
      <section className="card space-y-3 p-4" data-testid="fps-conflict">
        <div><h2 className="font-bold">{t('fps.conflict_title')}</h2><p className="text-sm text-mute">{t('fps.conflict_note')}</p></div>
        <SwitchRow label={t('fps.conflict_enabled')} checked={v.conflict_enabled === true} disabled={!can} testid="fps-conflict-enabled" def={FIELD_PWA_SEED.conflict_enabled} onChange={(on) => setF({ ...v, conflict_enabled: on })} />
        <SwitchRow label={t('fps.conflict_auto_merge')} checked={v.conflict_auto_merge === true} disabled={!can} testid="fps-conflict-auto-merge" def={FIELD_PWA_SEED.conflict_auto_merge} onChange={(on) => setF({ ...v, conflict_auto_merge: on })} />
        <SwitchRow label={t('fps.conflict_keep_both')} checked={v.conflict_keep_both !== false} disabled={!can} testid="fps-conflict-keep-both" def={FIELD_PWA_SEED.conflict_keep_both} onChange={(on) => setF({ ...v, conflict_keep_both: on })} />
        <SwitchRow label={t('fps.conflict_notify_owner')} checked={v.conflict_notify_owner !== false} disabled={!can} testid="fps-conflict-notify-owner" def={FIELD_PWA_SEED.conflict_notify_owner} onChange={(on) => setF({ ...v, conflict_notify_owner: on })} />
        {([['conflict_manual_fields', 'fps-conflict-manual-fields'], ['conflict_attachment_fields', 'fps-conflict-attachment-fields']] as const).map(([key, testid]) => (
          <label key={key} className="block text-sm">
            <span className="font-semibold">{t(`fps.${key}`)}</span>
            <input type="text" className="input mt-1 w-full" disabled={!can} data-testid={testid} value={(v[key] ?? []).join(', ')}
              onChange={(e) => setF({ ...v, [key]: e.target.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 200) })}  {...fieldAria(errs, `/sections/field_pwa/${key}`)}/>
            <FieldErr errs={errs} path={`/sections/field_pwa/${key}`} />
          </label>
        ))}
        {([['conflict_max_retries', 0, 50], ['conflict_backoff_base_seconds', 1, 86400], ['conflict_backoff_cap_seconds', 1, 604800]] as const).map(([key, min, max]) => (
          <label key={key} className="block text-sm">
            <span className="font-semibold">{t(`fps.${key}`)}</span>
            <input type="number" className="input mt-1 w-32" disabled={!can} min={min} max={max} data-testid={`fps-${key}`} value={v[key] ?? FIELD_PWA_SEED[key]}
              onChange={(e) => setF({ ...v, [key]: Number(e.target.value) })}  {...fieldAria(errs, `/sections/field_pwa/${key}`)}/>
            <span className="ms-2 text-xs text-mute">{min} – {max}</span>
            <FieldErr errs={errs} path={`/sections/field_pwa/${key}`} />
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
          <button type="button" className="btn btn-accent" data-testid="fps-save" data-sui-save="" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="fps-discard" disabled={!dirty} onClick={() => { setF(null); setFk(null); }}>{t('common.cancel')}</button>

          <button type="button" className="btn btn-accent" data-testid="fps-save" data-sui-save="" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="fps-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="fps-read-only">{t('tstd.settings_read_only')}</p>}
      <UnsavedGuard scope="settings" dirty={(!!f || fk !== null) && can} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, field_pwa: v, field_registers: { keys } }, reason, version: q.data.version }, { onSuccess: () => { setF(null); setFk(null); res(true); }, onError: () => res(false) }))} />
      <UnsavedGuard scope="settings" dirty={!!f && can} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, field_pwa: v }, reason, version: q.data.version }, { onSuccess: () => { setF(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="fps-dialog" title={t('fps.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, field_pwa: v, field_registers: { keys } }, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); setFk(null); } })} />

      )}
    </div>
  );
}
