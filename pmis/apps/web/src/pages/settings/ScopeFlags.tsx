import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useScopeFlags, useSaveScopeFlags, type ScopeFlag } from '@/api/scenario';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { StandardTable } from '@/components/StandardTable';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { fieldErrors } from '@/lib/fields';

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
        <StandardTable<ScopeFlag> screen="scope-flags" testid="sf-table" ariaLabel={t('scopeFlags.title')} search={false} export={false} exportName="scope-flags" noun="items"
          cols={[
            { id: 'code', label: t('scopeFlags.code'), w: 200, pinned: true, text: (x) => x.code, cell: (x) => <span className="mono">{x.code}{x.is_system && <span className="ms-1 text-xs text-mute">{t('scopeFlags.engine')}</span>}</span> },
            { id: 'label_en', label: t('companyDocs.label_en'), w: 220, action: true, text: () => '', cell: (x) => <input className="input" aria-label={t('companyDocs.label_en')} disabled={!can} data-testid={`sf-en-${x.code}`} value={x.label_en} onChange={(e) => set(x.code, { label_en: e.target.value })} /> },
            { id: 'label_ar', label: t('companyDocs.label_ar'), w: 220, action: true, text: () => '', cell: (x) => <input className="input" dir="rtl" aria-label={t('companyDocs.label_ar')} disabled={!can} data-testid={`sf-ar-${x.code}`} value={x.label_ar ?? ''} onChange={(e) => set(x.code, { label_ar: e.target.value })} /> },
            { id: 'reads', label: t('scopeFlags.reads'), w: 260, multi: true, text: (x) => (x.is_system ? t(`scopeFlags.sysdef.${x.code}`, { defaultValue: x.expr_cols.join(', ') || '-' }) : x.expr_cols.map((c) => t(`scopeFlags.cols.${c}`, { defaultValue: c })).join(', ')), cell: (x) => <span className="text-xs">{x.is_system ? t(`scopeFlags.sysdef.${x.code}`, { defaultValue: x.expr_cols.join(', ') || '-' }) : x.expr_cols.map((c) => t(`scopeFlags.cols.${c}`, { defaultValue: c })).join(', ')}</span> },
            { id: 'shown', label: t('companyDocs.shown'), w: 100, action: true, text: () => '', cell: (x) => (x.is_system ? null : <input type="checkbox" aria-label={t('companyDocs.shown')} disabled={!can} data-testid={`sf-active-${x.code}`} checked={x.is_active} onChange={(e) => set(x.code, { is_active: e.target.checked })} />) },
          ]}
          rows={list} rowId={(x) => x.code} rowTestId={(x) => `sf-row-${x.code}`} rowClass={(x) => (x.is_active ? '' : 'opacity-60')} />
      </div>
      <fieldset className="space-y-2 rounded border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t('scopeFlags.add')}</legend>
        <div className="flex flex-wrap items-center gap-2">
          <input className="input w-44" placeholder="code" disabled={!can} data-testid="sf-new-code" value={n.code} onChange={(e) => setN({ ...n, code: e.target.value })} />
          <input className="input" placeholder="Label EN" disabled={!can} data-testid="sf-new-en" value={n.label_en} onChange={(e) => setN({ ...n, label_en: e.target.value })} />
          <input className="input" dir="rtl" placeholder="التسمية" disabled={!can} data-testid="sf-new-ar" value={n.label_ar} onChange={(e) => setN({ ...n, label_ar: e.target.value })} />
        </div>
        <div className="flex flex-wrap gap-3">
          {q.data.site_columns.map((c) => (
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
