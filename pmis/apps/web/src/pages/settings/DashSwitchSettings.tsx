import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';
import { QueryFallback } from '@/components/States';

/**
 * One owner for the two-switch ui.features dashboard cards (jscpd
 * wave 3): default filter, empty state and number format keep their
 * section, seed, fields, testids and i18n keys; the guarded save
 * with reason, If-Match and audit row lives here. Display only.
 */
export function DashSwitchSettings<T extends Record<string, boolean>>(props: {
  prefix: string;
  section: string;
  seed: T;
  fields: { key: keyof T & string; testidSuffix: string }[];
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<T | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid={`${props.prefix}-error`}>{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid={`${props.prefix}-loading`} />;
  const saved = q.data.sections as unknown as Record<string, Partial<T> | undefined>;
  const v: T = f ?? { ...props.seed, ...saved[props.section] };
  const sections = { ...UI_FEATURES_SEED, ...q.data.sections, [props.section]: v } as never;
  return (
    <section className="card space-y-3 p-4" data-testid={`page-${props.prefix}`}>
      <div><h2 className="font-bold">{t(`${props.prefix}.title`)}</h2><p className="text-sm text-mute">{t(`${props.prefix}.note`)}</p></div>
      <SaveModelNote model="button" />
      {props.fields.map((field) => (
        <SwitchRow
          key={field.key}
          label={t(`${props.prefix}.${String(field.key)}`)}
          checked={v[field.key]}
          disabled={!can}
          testid={`${props.prefix}-${field.testidSuffix}`}
          def={props.seed[field.key]}
          onChange={(on) => setF({ ...v, [field.key]: on })}
        />
      ))}
      <FieldErr errs={errs} path={`/sections/${props.section}/${props.fields[0]!.key}`} />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid={`${props.prefix}-save`} data-sui-save="" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid={`${props.prefix}-discard`} disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid={`${props.prefix}-read-only`}>{t('tstd.settings_read_only')}</p>}
      <UnsavedGuard scope="settings" dirty={!!f} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ sections, reason, version: q.data.version }, { onSuccess: () => { setF(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`${props.prefix}-dialog`} title={t(`${props.prefix}.title`)} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
