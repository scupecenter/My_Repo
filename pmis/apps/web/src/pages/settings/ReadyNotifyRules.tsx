import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useReadyNotify, useSetReadyNotify, type ReadyNotifyRule } from '@/api/p4c';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { QueryFallback } from '@/components/States';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

/**
 * Settings, Registers, ready notices (contract 0.15.4997). One row per rule: when a record of the source register is approved (optionally only when one field has a
 * given value), the entry holders of the target register are told. The Procurement (HLC) to HLC rule is the seed and is on; the proposals are off.
 */
export function ReadyNotifyRulesScreen() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useReadyNotify(), set = useSetReadyNotify();
  const [draft, setDraft] = useState<ReadyNotifyRule[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-ready-notify"><QueryFallback queries={[q]} testid="ready-notify-loading" /></section>;
  const cur = draft ?? (q.data.rules as ReadyNotifyRule[]);
  const regs = q.data.registers;
  const ar = i18n.language === 'ar';
  const rname = (r: { register_key: string; name_en: string; name_ar?: string | null }) => (ar && r.name_ar) || r.name_en;
  const fieldsOf = (k: string) => regs.find((r) => r.register_key === k)?.fields ?? [];
  const lbl = (f: { code: string; label_en: string; label_ar?: string | null }) => (ar && f.label_ar) || f.label_en;
  const edit = (i: number, patch: Partial<ReadyNotifyRule>) => setDraft(cur.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const blank = (): ReadyNotifyRule => ({ key: `rule_${cur.length + 1}`, enabled: false, source_register: regs[0]?.register_key ?? '', when: null, target_register: regs[1]?.register_key ?? '', message_key: 'generic' });
  const invalid = cur.some((r) => !r.source_register || !r.target_register || r.source_register === r.target_register || (r.when !== null && (!r.when.field || !r.when.equals)));

  return (
    <section className="card space-y-3 p-4" data-testid="page-ready-notify">
      <h2 className="font-bold">{t('readyNotify.title')}</h2>
      <p className="text-sm text-mute">{t('readyNotify.note')}</p>
      <p className="mono text-xs text-mute" data-testid="ready-notify-version">{t('scopeMatch.version', { version: q.data.version })}{draft && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      {cur.map((r, i) => (
        <fieldset key={r.key + i} className="grid gap-2 rounded-md border border-line p-2 md:grid-cols-3" data-testid={`ready-rule-${i}`}>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" data-testid={`ready-enabled-${i}`} checked={r.enabled} onChange={(e) => edit(i, { enabled: e.target.checked })} />{t('readyNotify.enabled')}
            <span className="mono text-xs font-normal text-mute">{r.key}</span>
          </label>
          <label className="text-sm">{t('readyNotify.source')}
            <Select className="input mt-1" data-testid={`ready-source-${i}`} value={r.source_register} onChange={(e) => edit(i, { source_register: e.target.value, when: null })}>
              {regs.map((x) => <option key={x.register_key} value={x.register_key}>{rname(x)}</option>)}
            </Select>
          </label>
          <label className="text-sm">{t('readyNotify.target')}
            <Select className="input mt-1" data-testid={`ready-target-${i}`} value={r.target_register} onChange={(e) => edit(i, { target_register: e.target.value })}>
              {regs.map((x) => <option key={x.register_key} value={x.register_key}>{rname(x)}</option>)}
            </Select>
          </label>
          <label className="text-sm">{t('readyNotify.when_field')}
            <Select className="input mt-1" data-testid={`ready-when-field-${i}`} value={r.when?.field ?? ''} onChange={(e) => edit(i, { when: e.target.value ? { field: e.target.value, equals: r.when?.equals ?? '' } : null })}>
              <option value="">{t('readyNotify.when_any')}</option>
              {fieldsOf(r.source_register).map((f) => <option key={f.code} value={f.code}>{lbl(f)}</option>)}
            </Select>
          </label>
          {r.when && (
            <label className="text-sm">{t('readyNotify.when_equals')}
              <input className="input mt-1" data-testid={`ready-when-equals-${i}`} value={r.when.equals} maxLength={100} onChange={(e) => edit(i, { when: { field: r.when!.field, equals: e.target.value } })} />
            </label>
          )}
          <button type="button" className="btn btn-ghost text-sm" data-testid={`ready-remove-${i}`} onClick={() => setDraft(cur.filter((_, j) => j !== i))}><X size={14} />{t('readyNotify.remove')}</button>
        </fieldset>
      ))}
      <div className="flex gap-2">
        <button type="button" className="btn" data-testid="ready-add" disabled={cur.length >= 40} onClick={() => setDraft([...cur, blank()])}><Plus size={14} />{t('readyNotify.add')}</button>
        <button type="button" className="btn btn-accent" data-testid="ready-save" disabled={!draft || invalid} onClick={() => setOpen(true)}>{t('scopeMatch.save')}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data!.version, body: { rules: cur, reason } }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ready-dialog" title={t('readyNotify.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data!.version, body: { rules: cur, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
