import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveStateKindColours, useStateKindColours, type StateKindColours } from '../../api/stateKindColours';
import { ALL_STATE_KINDS, KIND_ICON, resolveKindTone, type AnyStateKind } from '../../lib/stateKind';
import { UnsavedGuard } from '../../lib/unsavedGuard';

/** Settings > Registers > State colours (L4-4, m-12, m-13, P4-4): the colour override per state kind.
 * One row per kind: its icon, its label, the shared default tone, and the override colour picker.
 * An override is a single #rrggbb background; the chip preview shows it with readable ink, and the
 * kind is never colour alone — the icon and the label always stay. Empty means the shared default. */
export default function StateKindColours() {
  const { t } = useTranslation();
  const { data, isLoading, error } = useStateKindColours();
  const save = useSaveStateKindColours();
  const [edits, setEdits] = useState<Partial<StateKindColours> | null>(null);
  const [reason, setReason] = useState('');
  const [saved, setSaved] = useState(false);
  const colours: Partial<StateKindColours> = edits ?? data?.colours ?? {};
  const setColours = (next: Partial<StateKindColours>) => setEdits(next);

  if (isLoading) return <div className="p-4">{t('common.loading')}</div>;
  if (error || !data) return <div className="p-4 text-lateInk">{t('common.error')}</div>;

  const changed = (ALL_STATE_KINDS as AnyStateKind[]).some((k) => (colours[k] ?? null) !== (data.colours[k] ?? null));

  const submit = (saveReason: string) =>
    new Promise<boolean>((resolve) => {
      setSaved(false);
      save.mutate(
        { colours, reason: saveReason, version: data.version },
        {
          onSuccess: () => { setSaved(true); setEdits(null); setReason(''); resolve(true); },
          onError: () => resolve(false),
        },
      );
    });

  return (
    <div className="space-y-4 p-4">
      <UnsavedGuard scope="settings" dirty={changed} needsReason label={t('state_colours.title')} onSave={submit} />
      <h2 className="text-lg font-semibold">{t('state_colours.title')}</h2>
      <p className="text-sm text-mute">{t('state_colours.note')}</p>
      <div className="text-sm" role="table" aria-label={t('state_colours.title')}>
        <div className="grid grid-cols-4 gap-2 text-start text-mute" role="row">
          <span className="py-2" role="columnheader">{t('state_colours.kind')}</span>
          <span className="py-2" role="columnheader">{t('state_colours.preview')}</span>
          <span className="py-2" role="columnheader">{t('state_colours.override')}</span>
          <span className="py-2" role="columnheader">{t('state_colours.reset')}</span>
        </div>
        {(ALL_STATE_KINDS as AnyStateKind[]).map((kind) => {
          const tone = resolveKindTone(kind, colours);
          const isDefault = (colours[kind] ?? null) === null;
          return (
            <div key={kind} className="grid grid-cols-4 items-center gap-2 border-t border-line" role="row">
              <span className="py-2" role="cell">
                <span className="font-medium">{t(`state_colours.kind_${kind}`)}</span>
                <span className="ms-2 text-xs text-mute">{kind}</span>
              </span>
              <span role="cell">
                <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${tone.className}`} style={tone.style}>
                  <span aria-hidden>{KIND_ICON[kind]}</span>
                  <span>{t(`state_colours.kind_${kind}`)}</span>
                </span>
              </span>
              <span role="cell">
                <input
                  type="color"
                  aria-label={`${t('state_colours.override')} ${t(`state_colours.kind_${kind}`)}`}
                  value={colours[kind] ?? '#888888'}
                  onChange={(e) => setColours({ ...colours, [kind]: e.target.value })}
                />
              </span>
              <span role="cell">
                <button
                  type="button"
                  className="btn"
                  disabled={isDefault}
                  onClick={() => setColours({ ...colours, [kind]: null })}
                >
                  {t('state_colours.reset')}
                </button>
              </span>
            </div>
          );
        })}
      </div>
      <div className="space-y-2">
        <label className="block text-sm">
          {t('common.reason')}
          <input className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button type="button" className="btn" disabled={!changed || !reason.trim() || save.isPending} onClick={() => void submit(reason)}>
          {t('common.save')}
        </button>
        {saved && <p className="text-sm text-doneInk">{t('common.saved')}</p>}
        {save.isError && <p className="text-sm text-lateInk">{t('common.error')}</p>}
      </div>
    </div>
  );
}
