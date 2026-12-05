import { Plus, X } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePickFills, useSetPickFills, type PickFill } from '@/api/p4c';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { QueryFallback } from '@/components/States';

/**
 * Settings, Registers, Fill on pick (migration 8013, C3-03). When a person picks a linked record in a form, the empty fields listed here are filled from the chosen
 * field of the linked record. Off by default (no rows). Filled values stay editable and are saved only with the form.
 */
export function PickFillsScreen() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = usePickFills(), set = useSetPickFills();
  const [draft, setDraft] = useState<PickFill[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-pickfills"><QueryFallback queries={[q]} testid="pickfills-loading" /></section>;
  const cur = draft ?? (q.data.rows as PickFill[]);
  const regs = q.data.registers;
  const reg = (k: string) => regs.find((r) => r.register_key === k);
  const fieldsOf = (k: string) => reg(k)?.fields ?? [];
  const linksOf = (k: string) => reg(k)?.links ?? [];
  const lbl = (f: { code: string; label_en: string; label_ar?: string | null }) => (i18n.language === 'ar' && f.label_ar) || f.label_en;
  const edit = (i: number, patch: Partial<PickFill>) => setDraft(cur.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const withLinks = regs.filter((r) => r.links.length > 0);
  const blank = (): PickFill => {
    const r = withLinks[0];
    const l = r?.links[0];
    return { register_key: r?.register_key ?? '', link_field: l?.field ?? '', field: fieldsOf(r?.register_key ?? '').find((f) => f.code !== l?.field)?.code ?? '', source_field: fieldsOf(l?.target_register ?? '')[0]?.code ?? '', enabled: false };
  };
  const invalid = cur.some((r) => !r.register_key || !r.link_field || !r.field || !r.source_field || r.field === r.link_field);
  const dup = cur.some((r, i) => cur.findIndex((x) => x.register_key === r.register_key && x.link_field === r.link_field && x.field === r.field) !== i);
  const save = (reason: string) => set.mutate({ version: q.data!.version, body: { rows: cur, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } });

  return (
    <section className="card space-y-3 p-4" data-testid="page-pickfills">
      <h2 className="font-bold">{t('pickFills.title')}</h2>
      <p className="text-sm text-mute">{t('pickFills.note')}</p>
      <p className="mono text-xs text-mute" data-testid="pickfills-version">{t('scopeMatch.version', { version: q.data.version })}{draft && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      {cur.length === 0 && <p className="text-sm" data-testid="pickfills-off">{t('pickFills.off')}</p>}
      {cur.map((r, i) => (
        <fieldset key={i} className="grid gap-2 rounded-md border border-line p-2 md:grid-cols-3" data-testid={`pickfills-row-${i}`}>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" data-testid={`pickfills-enabled-${i}`} checked={r.enabled} onChange={(e) => edit(i, { enabled: e.target.checked })} />{t('pickFills.enabled')}
          </label>
          <label className="text-sm">{t('pickFills.register')}
            <select className="input mt-1" data-testid={`pickfills-register-${i}`} value={r.register_key}
              onChange={(e) => { const l = linksOf(e.target.value)[0]; edit(i, { register_key: e.target.value, link_field: l?.field ?? '', field: '', source_field: fieldsOf(l?.target_register ?? '')[0]?.code ?? '' }); }}>
              {withLinks.map((x) => <option key={x.register_key} value={x.register_key}>{x.register_key}</option>)}
            </select>
          </label>
          <label className="text-sm">{t('pickFills.link')}
            <select className="input mt-1" data-testid={`pickfills-link-${i}`} value={r.link_field}
              onChange={(e) => edit(i, { link_field: e.target.value, source_field: fieldsOf(linksOf(r.register_key).find((l) => l.field === e.target.value)?.target_register ?? '')[0]?.code ?? '' })}>
              {linksOf(r.register_key).map((l) => <option key={l.field} value={l.field}>{l.field} → {l.target_register}</option>)}
            </select>
          </label>
          <label className="text-sm">{t('pickFills.source_field')}
            <select className="input mt-1" data-testid={`pickfills-source-${i}`} value={r.source_field} onChange={(e) => edit(i, { source_field: e.target.value })}>
              {fieldsOf(linksOf(r.register_key).find((l) => l.field === r.link_field)?.target_register ?? '').map((f) => <option key={f.code} value={f.code}>{lbl(f)}</option>)}
            </select>
          </label>
          <label className="text-sm">{t('pickFills.field')}
            <select className="input mt-1" data-testid={`pickfills-field-${i}`} value={r.field} onChange={(e) => edit(i, { field: e.target.value })}>
              <option value="" disabled>—</option>
              {fieldsOf(r.register_key).filter((f) => f.code !== r.link_field).map((f) => <option key={f.code} value={f.code}>{lbl(f)}</option>)}
            </select>
          </label>
          <button type="button" className="btn btn-ghost text-sm" data-testid={`pickfills-remove-${i}`} onClick={() => setDraft(cur.filter((_, j) => j !== i))}><X size={14} />{t('pickFills.remove')}</button>
        </fieldset>
      ))}
      {dup && <p className="text-sm text-late" role="alert" data-testid="pickfills-dup">{t('pickFills.duplicate')}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn" data-testid="pickfills-add" disabled={cur.length >= 100 || withLinks.length === 0} onClick={() => setDraft([...cur, blank()])}><Plus size={14} />{t('pickFills.add')}</button>
        <button className="btn btn-accent" data-testid="pickfills-save" disabled={!draft || invalid || dup} onClick={() => setOpen(true)}>{t('scopeMatch.save')}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data!.version, body: { rows: cur, reason } }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && <FormDialog open onClose={() => setOpen(false)} testid="pickfills-dialog" title={t('pickFills.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null} onSubmit={save} />}
    </section>
  );
}
