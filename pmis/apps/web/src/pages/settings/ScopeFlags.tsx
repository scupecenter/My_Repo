import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useScopeFlags, useSaveScopeFlags, type ScopeFlag } from '@/api/scenario';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { fieldErrors } from '@/lib/fields';
import { PlainInput } from '@/components/fieldTypeLibrary';

/**
 * Settings > SLA > Scope flags (LS-6, 0.15.1093): the workflow scope flags a scenario rule can read. The engine flags keep their
 * code and their definition, only the labels are editable; a new flag is an OR over the site scope columns and works in the
 * Scenario rules at once. A flag is hidden, never deleted.
 */
export function ScopeFlags() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useScopeFlags(), save = useSaveScopeFlags();
  const [rows, setRows] = useState<ScopeFlag[] | null>(null);
  const [open, setOpen] = useState(false);
  const [n, setN] = useState({ code: '', label_en: '', label_ar: '', cols: [] as string[] });
  if (!q.data) return <section className="card p-4" data-testid="page-scope-flags"><QueryFallback queries={[q]} testid="sf-loading" /></section>;
  const list = rows ?? q.data.flags;
  const can = q.data.can_edit;
  const errs = fieldErrors(save.error);
  const set = (code: string, p: Partial<ScopeFlag>) => setRows(list.map((x) => (x.code === code ? { ...x, ...p } : x)));
  const body = (reason: string) => ({ version: q.data.version, body: { reason, flags: list } });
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
                <td><PlainInput type="text" code="field" value={x.label_en} onChange={(nv) => set(x.code, { label_en: nv })} disabled={!can} extra={{ className: "input", testid: `sf-en-${x.code}` }} /></td>
                <td><PlainInput type="text" code="field" value={x.label_ar ?? ''} onChange={(nv) => set(x.code, { label_ar: nv })} disabled={!can} extra={{ className: "input", dir: "rtl", testid: `sf-ar-${x.code}` }} /></td>
                <td className="text-xs">{x.is_system ? t(`scopeFlags.sysdef.${x.code}`, { defaultValue: x.expr_cols.join(', ') || '-' }) : x.expr_cols.map((c) => t(`scopeFlags.cols.${c}`, { defaultValue: c })).join(', ')}</td>
                <td>{x.is_system ? null : <PlainInput type="yes_no" code="field" value={(x.is_active) ? 'true' : ''} onChange={(nv) => set(x.code, { is_active: (nv === 'true') })} disabled={!can} extra={{ testid: `sf-active-${x.code}` }} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t('scopeFlags.add')}</legend>
        <div className="flex flex-wrap items-center gap-2">
          <PlainInput type="text" code="sf-new-code" value={n.code} onChange={(nv) => setN({ ...n, code: nv })} disabled={!can} extra={{ className: "input w-44", placeholder: "code", testid: "sf-new-code" }} />
          <PlainInput type="text" code="sf-new-en" value={n.label_en} onChange={(nv) => setN({ ...n, label_en: nv })} disabled={!can} extra={{ className: "input", placeholder: "Label EN", testid: "sf-new-en" }} />
          <PlainInput type="text" code="sf-new-ar" value={n.label_ar} onChange={(nv) => setN({ ...n, label_ar: nv })} disabled={!can} extra={{ className: "input", dir: "rtl", placeholder: "التسمية", testid: "sf-new-ar" }} />
        </div>
        <div className="flex flex-wrap gap-3">
          {q.data.site_columns.map((c) => (
            <label key={c} className="flex items-center gap-1 text-sm">
              <PlainInput type="yes_no" code="field" value={(n.cols.includes(c)) ? 'true' : ''} onChange={(nv) => setN({ ...n, cols: (nv === 'true') ? [...n.cols, c] : n.cols.filter((x) => x !== c) })} disabled={!can} extra={{ testid: `sf-new-col-${c}` }} />{t(`scopeFlags.cols.${c}`, { defaultValue: c })}
            </label>
          ))}
        </div>
        <button className="btn" data-testid="sf-add" disabled={!can || !addable}
          onClick={() => { setRows([...list, { code: n.code, label_en: n.label_en.trim(), label_ar: n.label_ar.trim() || null, is_system: false, expr_cols: n.cols, is_active: true }]); setN({ code: '', label_en: '', label_ar: '', cols: [] }); }}>
          {t('scopeFlags.add')}</button>
      </fieldset>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <p className="mono text-xs text-mute" data-testid="sf-version">{t('scopeMatch.version', { version: q.data.version })}</p>
      <button className="btn btn-accent" data-testid="sf-save" disabled={!can || !rows} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={!!rows} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="sf-dialog" title={t('scopeFlags.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setRows(null); } })} />
      )}
    </section>
  );
}
