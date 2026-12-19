import { Eye } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetViewLogSettings, useViewLog, useViewLogSettings } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useSettingsPageBar } from './SettingsShell';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const TYPE_KEYS = ['staff', 'site', 'audit'] as const;

/**
 * Settings > Security > Who-viewed log (N-092, read-only part; migration 0899, contract 0.15.899). Which sensitive reads are
 * recorded (a staff card, a site record, the audit log page), and the recorded rows: who looked at what, when. Off for every
 * type by default. A System Admin changes the types with a reason and a step-up (audited security_view_log_update); reading
 * the rows is System Admin only. The rows live in the audit log, so they keep its retention and integrity.
 */
export function ViewLogSettingsPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useViewLogSettings(), set = useSetViewLogSettings();
  const [draft, setDraft] = useState<string[] | null>(null);
  const [open, setOpen] = useState(false);
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the page keeps its own buttons
  const inShell = useSettingsPageBar({ dirty: !!draft && !!q.data && JSON.stringify([...draft].sort()) !== JSON.stringify([...q.data.entity_types].sort()), saving: set.isPending, saveTestId: 'viewlog-save', onSave: () => setOpen(true), onDiscard: () => setDraft(null) });
  const [type, setType] = useState<string | null>(null);
  const log = useViewLog(type);
  if (!q.data) return <QueryFallback queries={[q]} testid="viewlog-loading" />;
  const cur = q.data;
  const v = draft ?? cur.entity_types;
  const dirty = JSON.stringify([...v].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))) !== JSON.stringify([...cur.entity_types].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)));
  const toggle = (k: string) => setDraft(v.includes(k) ? v.filter((x) => x !== k) : [...v, k]);
  const save = (reason: string, done?: (ok: boolean) => void) => {
    set.mutate({ version: cur.version, entity_types: [...v].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)), reason },
      { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done?.(true); }, onError: () => done?.(false) });
  };
  const ar = i18n.language === 'ar';
  const rows = log.data?.rows ?? [];
  return (
    <section className="card space-y-4 p-4" data-testid="page-view-log">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Eye size={16} aria-hidden />{t('viewlog.title')}</h2>
        <p className="text-sm text-mute">{t('viewlog.note')}</p>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('viewlog.types')}</legend>
        {TYPE_KEYS.map((k) => (
          <label key={k} aria-label={t(`viewlog.type_${k}`)} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid={`viewlog-type-${k}`} checked={v.includes(k)} onChange={() => toggle(k)} />
            <span><span className="font-semibold">{t(`viewlog.type_${k}`)}</span><span className="block text-xs text-mute">{t(`viewlog.type_${k}_note`)}</span></span>
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-mute" data-testid="viewlog-updated">
        {cur.updated_by && cur.updated_at ? t('training.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('viewlog.never')}
      </p>
      {inShell ? null : <button className="btn btn-accent" data-testid="viewlog-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('viewlog.title')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="viewlog-dialog" title={t('viewlog.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason)}>
          <p className="text-sm text-mute" data-testid="viewlog-confirm">{t('viewlog.confirm', { types: v.length ? v.map((k) => t(`viewlog.type_${k}`)).join(', ') : t('viewlog.none') })}</p>
        </FormDialog>
      )}
      <div className="space-y-2 border-t border-line pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">{t('viewlog.rows')}</h3>
          <button className={`btn ${type === null ? 'btn-accent' : ''}`} data-testid="viewlog-filter-all" onClick={() => setType(null)}>{t('viewlog.all')}</button>
          {TYPE_KEYS.map((k) => (
            <button key={k} className={`btn ${type === k ? 'btn-accent' : ''}`} data-testid={`viewlog-filter-${k}`} onClick={() => setType(k)}>{t(`viewlog.type_${k}`)}</button>
          ))}
        </div>
        {!log.data && <QueryFallback queries={[log]} testid="viewlog-rows-loading" />}
        {log.data && (
          rows.length === 0
            ? <p className="text-sm text-mute" data-testid="viewlog-empty">{t('viewlog.empty')}</p>
            : <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="viewlog-table">
                  <thead><tr className="border-b border-line text-xs text-mute">
                    <th className="px-2 py-1 text-start font-semibold">{t('viewlog.col_when')}</th>
                    <th className="px-2 py-1 text-start font-semibold">{t('viewlog.col_who')}</th>
                    <th className="px-2 py-1 text-start font-semibold">{t('viewlog.col_what')}</th>
                  </tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i} className="border-b border-line" data-testid={`viewlog-row-${i}`}>
                        <td className="px-2 py-1" dir="ltr">{fmtDateTime(r.at, ar ? 'ar' : 'en')}</td>
                        <td className="px-2 py-1 font-semibold">{r.actor?.display_name ?? '—'}</td>
                        <td className="px-2 py-1 text-mute">{t(`viewlog.type_${r.entity_type}`, { defaultValue: r.entity_type })}{r.entity_id ? ` · ${r.entity_id}` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
        )}
      </div>
    </section>
  );
}
