import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLibraryAutoGenerate, useSetLibraryAutoGenerate } from '@/api/settings';
import { InlinePanel } from '@/components/InlinePanel';
import { registerErrorMessage } from '@/lib/registerErrors';

/** AUTO: the approved forms that are generated when their trigger task opens (hourly step). Off by default; the server decides who may change it, with a reason, version and audit. */
export function LibraryAutoGenerate() {
  const { t, i18n } = useTranslation();
  const q = useLibraryAutoGenerate();
  const save = useSetLibraryAutoGenerate();
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [codes, setCodes] = useState<string[]>([]);
  const cur = q.data;
  if (!cur) return null;
  const ar = i18n.language.startsWith('ar');
  const nameOf = (c: string) => { const e = cur.eligible.find((x) => x.code === c); return e ? (ar && e.name_ar ? e.name_ar : e.name_en) : c; };
  return (
    <section className="card p-3" data-testid="lib-auto-generate">
      <h2 className="mb-2 font-semibold">{t('ft.auto_title')}</h2>
      <p className="text-sm text-mute">{t('ft.auto_note')}</p>
      <p className="mt-2 text-sm" data-testid="lib-auto-state">
        {cur.enabled ? t('ft.auto_on', { count: cur.codes.length }) : t('ft.auto_off')}
        {cur.enabled && cur.codes.length > 0 ? ` (${cur.codes.map(nameOf).join(', ')})` : ''}
        {cur.can_edit && <button type="button" className="btn ms-2" data-testid="lib-auto-edit" onClick={() => { setEnabled(cur.enabled); setCodes(cur.codes); setOpen(true); }}>{t('ft.auto_edit')}</button>}
      </p>
      {open && (
        <div className="mt-3">
          <InlinePanel testid="lib-auto-panel" title={t('ft.auto_title')} onClose={() => setOpen(false)} busy={save.isPending}
            error={save.isError ? registerErrorMessage(t, save.error) : null}
            onSubmit={(reason) => save.mutate({ version: cur.version, enabled, codes, reason }, { onSuccess: () => setOpen(false) })}>
            <label className="flex items-center gap-2">
              <input type="checkbox" data-testid="lib-auto-enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              {t('ft.auto_enabled')}
            </label>
            {cur.eligible.length === 0 && <p className="mt-2 text-sm text-mute">{t('ft.auto_none')}</p>}
            <ul className="mt-2 space-y-1">
              {cur.eligible.map((f) => (
                <li key={f.code}>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" data-testid={`lib-auto-code-${f.code}`} checked={codes.includes(f.code)}
                      onChange={(e) => setCodes(e.target.checked ? [...codes, f.code] : codes.filter((c) => c !== f.code))} />
                    <span className="font-mono">{f.code}</span> {ar && f.name_ar ? f.name_ar : f.name_en}
                    <span className="text-mute">({t('ft.auto_trigger', { task: f.trigger_task_code })})</span>
                  </label>
                </li>
              ))}
            </ul>
          </InlinePanel>
        </div>
      )}
    </section>
  );
}
