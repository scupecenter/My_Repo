import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useScopeFlags, useSaveScopeFlags, type ScopeFlag } from '@/api/scenario';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useSettingsPageBar } from './SettingsShell';
import { fieldErrors } from '@/lib/fields';

/**
 * Settings > SLA > Scope flags (LS-6, 0.15.1093): the workflow scope flags a scenario rule can read. The engine flags keep their
 * code and their definition, only the labels are editable; a new flag is an OR over the site scope columns and works in the
 * Scenario rules at once. A flag is hidden, never deleted.
 */
export function ScopeFlags() {
  const q = useScopeFlags();
  if (!q.data) return <section className="card p-4" data-testid="page-scope-flags"><QueryFallback queries={[q]} testid="sf-loading" /></section>;
  return <ScopeFlagsForm data={q.data} />;
}

function ScopeFlagsForm({ data }: { data: NonNullable<ReturnType<typeof useScopeFlags>['data']> }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveScopeFlags();
  const [rows, setRows] = useState<ScopeFlag[] | null>(null);
  const [open, setOpen] = useState(false);
  const [n, setN] = useState({ code: '', label_en: '', label_ar: '', cols: [] as string[] });
  const list = rows ?? data.flags;
  const can = data.can_edit;
  const errs = fieldErrors(save.error);
  const set = (code: string, p: Partial<ScopeFlag>) => setRows(list.map((x) => (x.code === code ? { ...x, ...p } : x)));
  const body = (reason: string) => ({ version: data.version, body: { reason, flags: list } });
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the page keeps its own Save button
  const inShell = useSettingsPageBar({ enabled: can, dirty: !!rows, saving: save.isPending, saveTestId: 'sf-save', onSave: () => setOpen(true), onDiscard: () => setRows(null) });
  const addable = /^[a-z][a-z0-9_]{1,40}$/.test(n.code) && n.label_en.trim() !== '' && n.cols.length > 0 && !list.some((x) => x.code === n.code);
  return (
    <section className="card space-y-3 p-4" data-testid="page-scope-flags">
      <h2 className="font-bold">{t('scopeFlags.title')}</h2>
      <p className="text-sm text-mute">{t('scopeFlags.note')}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-start"><th className="text-start">{t('scopeFlags.code')}</th><th className="text-start">{t('companyDocs.label_en')}</th><th className="text-start">{t('companyDocs.label_ar')}</th><th className="text-start">{t('scopeFlags.reads')}</th><th className="text-start">{t('companyDocs.shown')}</th></tr></thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.code} data-testid={`sf-row-${x.code}`} className={x.is_active ? '' : 'opacity-60'}>
                <td className="mono">{x.code}{x.is_system && <span className="ms-1 text-xs text-mute">{t('scopeFlags.engine')}</span>}</td>
                <td><input className="input" disabled={!can} data-testid={`sf-en-${x.code}`} value={x.label_en} onChange={(e) => set(x.code, { label_en: e.target.value })} /></td>
                <td><input className="input" dir="rtl" disabled={!can} data-testid={`sf-ar-${x.code}`} value={x.label_ar ?? ''} onChange={(e) => set(x.code, { label_ar: e.target.value })} /></td>
                <td className="text-xs">{x.is_system ? t(`scopeFlags.sysdef.${x.code}`, { defaultValue: x.expr_cols.join(', ') || '-' }) : x.expr_cols.map((c) => t(`scopeFlags.cols.${c}`, { defaultValue: c })).join(', ')}</td>
                <td>{x.is_system ? null : <input type="checkbox" disabled={!can} data-testid={`sf-active-${x.code}`} checked={x.is_active} onChange={(e) => set(x.code, { is_active: e.target.checked })} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t('scopeFlags.add')}</legend>
        <div className="flex flex-wrap items-center gap-2">
          <input className="input w-44" placeholder="code" disabled={!can} data-testid="sf-new-code" value={n.code} onChange={(e) => setN({ ...n, code: e.target.value })} />
          <input className="input" placeholder="Label EN" disabled={!can} data-testid="sf-new-en" value={n.label_en} onChange={(e) => setN({ ...n, label_en: e.target.value })} />
          <input className="input" dir="rtl" placeholder="التسمية" disabled={!can} data-testid="sf-new-ar" value={n.label_ar} onChange={(e) => setN({ ...n, label_ar: e.target.value })} />
        </div>
        <div className="flex flex-wrap gap-3">
          {data.site_columns.map((c) => (
            <label key={c} className="flex items-center gap-1 text-sm">
              <input type="checkbox" disabled={!can} data-testid={`sf-new-col-${c}`} checked={n.cols.includes(c)}
                onChange={(e) => setN({ ...n, cols: e.target.checked ? [...n.cols, c] : n.cols.filter((x) => x !== c) })} />{t(`scopeFlags.cols.${c}`, { defaultValue: c })}
            </label>
          ))}
        </div>
        <button className="btn" data-testid="sf-add" disabled={!can || !addable}
          onClick={() => { setRows([...list, { code: n.code, label_en: n.label_en.trim(), label_ar: n.label_ar.trim() || null, is_system: false, expr_cols: n.cols, is_active: true }]); setN({ code: '', label_en: '', label_ar: '', cols: [] }); }}>
          {t('scopeFlags.add')}</button>
      </fieldset>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <p className="mono text-xs text-mute" data-testid="sf-version">{t('scopeMatch.version', { version: data.version })}</p>
      {(inShell && can) ? null : <button className="btn btn-accent" data-testid="sf-save" disabled={!can || !rows} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={!!rows} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="sf-dialog" title={t('scopeFlags.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setRows(null); } })} />
      )}
    </section>
  );
}
