import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import { useRegisterDefs } from '@/api/registers';
import { useExistingRowsSettings, useSetExistingRowsSettings } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';

type Mode = 'skip' | 'update' | 'create';

/**
 * Settings, Data > Imports: "Rows that match an existing record" (DAY1-8, contract 0.15.4231, migration 4231, setting imports.existing_rows). `update`
 * (default, as before: the record is updated, the preview shows the per-field old -> new diff), `skip` (the row is set aside, listed in the batch review
 * and the error report, never approved, saved or exported) or `create` (a new record, its unique key suffixed with " (2)"). A default for every register
 * and an override per register. Covers every register import through the shared upload path; master, sites, stream, list-values and holiday templates are
 * not covered. Read by everyone; changed with a reason by a System Admin or an all-regions delegate of settings.
 */
export function ExistingRowsCard() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useExistingRowsSettings(), set = useSetExistingRowsSettings(), defs = useRegisterDefs();
  const [def, setDef] = useState<Mode | null>(null);
  const [regs, setRegs] = useState<Record<string, Mode> | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="existrows-loading" />;
  const cur = q.data;
  const mode = def ?? cur.default;
  const over = regs ?? (cur.registers as Record<string, Mode>);
  const dirty = mode !== cur.default || JSON.stringify(Object.entries(over).sort()) !== JSON.stringify(Object.entries(cur.registers).sort());
  const ar = i18n.language === 'ar';
  const setReg = (key: string, v: string) => {
    const next = { ...over };
    if (v === 'default') delete next[key]; else next[key] = v as Mode;
    setRegs(next);
  };
  return (
    <section className="card mt-4 space-y-3 p-4" data-testid="page-existrows-settings">
      <h2 className="font-bold">{t('existRows.title')}</h2>
      <p className="text-sm text-mute">{t('existRows.note')}</p>
      <div>
        <label htmlFor="existrows-default" className="text-sm font-semibold">{t('existRows.default')}</label>
        <select id="existrows-default" className="input ms-2 w-auto" data-testid="existrows-default" value={mode} disabled={!cur.can_edit} onChange={(e) => setDef(e.target.value as Mode)}>
          <option value="update">{t('existRows.update')}</option>
          <option value="skip">{t('existRows.skip')}</option>
          <option value="create">{t('existRows.create')}</option>
        </select>
        <Tip text={t('existRows.hint')}><span className="ms-2 inline-flex align-middle text-mute" tabIndex={0} role="img" aria-label={t('existRows.hint')}><Info size={14} aria-hidden /></span></Tip>
      </div>
      <details data-testid="existrows-registers">
        <summary className="cursor-pointer text-sm font-semibold">{t('existRows.per_register', { count: Object.keys(over).length })}</summary>
        <ul className="mt-2 grid gap-1 sm:grid-cols-2">
          {(defs.data ?? []).map((d) => (
            <li key={d.register_key} className="flex items-center justify-between gap-2 text-sm">
              <label htmlFor={`existrows-${d.register_key}`}>{ar ? (d.name_ar || d.name_en) : d.name_en}</label>
              <select id={`existrows-${d.register_key}`} className="input py-1" data-testid={`existrows-reg-${d.register_key}`} value={over[d.register_key] ?? 'default'} disabled={!cur.can_edit} onChange={(e) => setReg(d.register_key, e.target.value)}>
                <option value="default">{t('existRows.use_default')}</option>
                <option value="update">{t('existRows.update')}</option>
                <option value="skip">{t('existRows.skip')}</option>
                <option value="create">{t('existRows.create')}</option>
              </select>
            </li>
          ))}
        </ul>
      </details>
      <p className="text-xs text-mute">{t('existRows.excluded')}</p>
      {cur.can_edit
        ? <button className="btn btn-accent" data-testid="existrows-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
        : <p className="text-sm text-mute" data-testid="existrows-readonly">{t('importsSettings.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="existrows-dialog" title={t('existRows.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, default: mode, registers: over, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDef(null); setRegs(null); } })}>
          <p className="text-sm text-mute">{t('existRows.confirm', { mode: t(`existRows.${mode}`) })}</p>
        </FormDialog>
      )}
    </section>
  );
}
