import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRelationScheduling, useSetRelationScheduling, type RelationSchedulingPair } from '@/api/p4c';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { QueryFallback } from '@/components/States';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings, Registers, relation scheduling (contract 0.15.5000). One row per pair: when a record of the blocker register blocks a record of the blocked register and the
 * blocker date is later than the blocked date, a daily run proposes the new date to the entry holders of the blocked register. It never writes a record. Off by default.
 */
export function RelationSchedulingScreen() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useRelationScheduling(), set = useSetRelationScheduling();
  const [draft, setDraft] = useState<{ enabled: boolean; pairs: RelationSchedulingPair[] } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-relation-scheduling"><QueryFallback queries={[q]} testid="relation-scheduling-loading" /></section>;
  const cur = draft ?? { enabled: q.data.enabled, pairs: q.data.pairs as RelationSchedulingPair[] };
  const regs = q.data.registers;
  const ar = i18n.language === 'ar';
  const rname = (r: { name_en: string; name_ar?: string | null }) => (ar && r.name_ar) || r.name_en;
  const fieldsOf = (k: string) => regs.find((r) => r.register_key === k)?.fields ?? [];
  const lbl = (f: { label_en: string; label_ar?: string | null }) => (ar && f.label_ar) || f.label_en;
  const setPairs = (pairs: RelationSchedulingPair[]) => setDraft({ enabled: cur.enabled, pairs });
  const edit = (i: number, patch: Partial<RelationSchedulingPair>) => setPairs(cur.pairs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const blank = (): RelationSchedulingPair => {
    const a = regs[0], b = regs[0];
    return { key: `pair_${cur.pairs.length + 1}`, enabled: false, blocker_register: a?.register_key ?? '', blocker_field: a?.fields[0]?.code ?? '', blocked_register: b?.register_key ?? '', blocked_field: b?.fields[0]?.code ?? '' };
  };
  const invalid = cur.pairs.some((p) => !p.blocker_field || !p.blocked_field);
  const body = { enabled: cur.enabled, pairs: cur.pairs };

  return (
    <section className="card space-y-3 p-4" data-testid="page-relation-scheduling">
      <h2 className="font-bold">{t('relationScheduling.title')}</h2>
      <p className="text-sm text-mute">{t('relationScheduling.note')}</p>
      <p className="mono text-xs text-mute" data-testid="relation-scheduling-version">{t('scopeMatch.version', { version: q.data.version })}{draft && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="relsched-enabled" checked={cur.enabled} onChange={(e) => setDraft({ enabled: e.target.checked, pairs: cur.pairs })} />{t('relationScheduling.enabled')}
      </label>
      {cur.pairs.map((p, i) => (
        <fieldset key={p.key + i} className="grid gap-2 rounded-md border border-line p-2 md:grid-cols-3" data-testid={`relsched-pair-${i}`}>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" data-testid={`relsched-pair-enabled-${i}`} checked={p.enabled} onChange={(e) => edit(i, { enabled: e.target.checked })} />{t('relationScheduling.pair_on')}
            <span className="mono text-xs font-normal text-mute">{p.key}</span>
          </label>
          <label className="text-sm">{t('relationScheduling.blocker_register')}
            <select className="input mt-1" data-testid={`relsched-blocker-register-${i}`} value={p.blocker_register} onChange={(e) => edit(i, { blocker_register: e.target.value, blocker_field: fieldsOf(e.target.value)[0]?.code ?? '' })}>
              {regs.map((x) => <option key={x.register_key} value={x.register_key}>{rname(x)}</option>)}
            </select>
          </label>
          <label className="text-sm">{t('relationScheduling.blocker_field')}
            <select className="input mt-1" data-testid={`relsched-blocker-field-${i}`} value={p.blocker_field} onChange={(e) => edit(i, { blocker_field: e.target.value })}>
              {fieldsOf(p.blocker_register).map((f) => <option key={f.code} value={f.code}>{lbl(f)}</option>)}
            </select>
          </label>
          <span />
          <label className="text-sm">{t('relationScheduling.blocked_register')}
            <select className="input mt-1" data-testid={`relsched-blocked-register-${i}`} value={p.blocked_register} onChange={(e) => edit(i, { blocked_register: e.target.value, blocked_field: fieldsOf(e.target.value)[0]?.code ?? '' })}>
              {regs.map((x) => <option key={x.register_key} value={x.register_key}>{rname(x)}</option>)}
            </select>
          </label>
          <label className="text-sm">{t('relationScheduling.blocked_field')}
            <select className="input mt-1" data-testid={`relsched-blocked-field-${i}`} value={p.blocked_field} onChange={(e) => edit(i, { blocked_field: e.target.value })}>
              {fieldsOf(p.blocked_register).map((f) => <option key={f.code} value={f.code}>{lbl(f)}</option>)}
            </select>
          </label>
          <button type="button" className="btn btn-ghost text-sm" data-testid={`relsched-remove-${i}`} onClick={() => setPairs(cur.pairs.filter((_, j) => j !== i))}><X size={14} />{t('relationScheduling.remove')}</button>
        </fieldset>
      ))}
      <div className="flex gap-2">
        <button type="button" className="btn" data-testid="relsched-add" disabled={cur.pairs.length >= 20 || regs.length === 0} onClick={() => setPairs([...cur.pairs, blank()])}><Plus size={14} />{t('relationScheduling.add')}</button>
        <button className="btn btn-accent" data-testid="relsched-save" disabled={!draft || invalid} onClick={() => setOpen(true)}>{t('scopeMatch.save')}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data!.version, body: { ...body, reason } }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="relsched-dialog" title={t('relationScheduling.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data!.version, body: { ...body, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
