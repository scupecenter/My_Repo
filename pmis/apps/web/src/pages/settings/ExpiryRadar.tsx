import { LoadingSkeleton } from '@/components/States';
import { Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useExpiryRadar, useSaveExpiryRadar, type ExpiryRadarContractPayments, type ExpiryRadarDelegationEnds, type ExpiryRadarInput } from '@/api/expiryRadar';
import { errText, FormDialog } from '@/components/FormDialog';
import { Tip } from '@/components/Tip';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { fmtDateTime } from '@/lib/time';
import { FieldErr } from './Calendar';
import { ExpiryList } from './ExpiryList';
import { OtherReminders } from './OtherReminders';
import { useSettingsPageBar } from './SettingsShell';

type Row = ExpiryRadarInput['registers'][number];
const MAX_LEADS = 6;

/** One reminder source (4731): its switch and lead times, edited like a register row. */
function ReminderSource({ id, title, hint, value, onChange, errs }: {
  id: string; title: string; hint: string; value: ExpiryRadarContractPayments;
  onChange: (v: ExpiryRadarContractPayments) => void; errs: ReturnType<typeof fieldErrors>;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');
  const addLead = () => {
    const n = Number(draft);
    if (!Number.isInteger(n) || n < 1 || n > 365 || value.lead_days.includes(n) || value.lead_days.length >= MAX_LEADS) return;
    onChange({ ...value, lead_days: [...value.lead_days, n].sort((a, b) => a - b) });
    setDraft('');
  };
  return (
    <li className="space-y-2 rounded-md border border-line p-3" data-testid={`radar-row-${id}`}>
      <div className="flex flex-wrap items-center gap-3">
        <b className="min-w-40">{title}</b>
        <label className="flex items-center gap-2 text-sm" title={t('radar.on_hint')}>
          <input type="checkbox" data-testid={`radar-on-${id}`} checked={value.enabled} onChange={(e) => onChange({ ...value, enabled: e.target.checked })} />{t('radar.on')}
        </label>
      </div>
      <p className="text-sm text-mute">{hint}</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{t('radar.lead')}</span>
        {value.lead_days.map((d) => (
          <span key={d} className="chip bg-card2 gap-1" data-testid={`radar-lead-${id}-${d}`}>
            {t('radar.days', { count: d })}
            <Tip text={t('radar.lead_remove_hint', { days: d })}>
              <button type="button" className="inline-flex" aria-label={t('radar.lead_remove_hint', { days: d })} onClick={() => onChange({ ...value, lead_days: value.lead_days.filter((x) => x !== d) })}><X size={12} /></button>
            </Tip>
          </span>
        ))}
        {value.lead_days.length < MAX_LEADS && (
          <span className="inline-flex items-center gap-1">
            <input type="number" min={1} max={365} className="input w-20" aria-label={t('radar.lead_add_label')} data-testid={`radar-lead-input-${id}`} value={draft}
              onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLead(); } }} />
            <Tip text={t('radar.lead_add_hint')}>
              <button type="button" className="btn px-2" aria-label={t('radar.lead_add_hint')} data-testid={`radar-lead-add-${id}`} onClick={addLead}><Plus size={14} /></button>
            </Tip>
          </span>
        )}
      </div>
      <FieldErr errs={errs} path={`/${id}/lead_days`} />
      <FieldErr errs={errs} path={`/${id}/enabled`} />
    </li>
  );
}

/**
 * Settings > Alerts > Expiry radar (migration 0760). The radar (0360) warns the Matrix holders of a register, in the bell, when a date that ends something (permit valid to, lease expiry,
 * equipment due date) is close. This screen edits the one setting it reads: the switch and, for each register, which date field counts and how many days before to warn (up to 6 times).
 * Saved with a reason, If-Match and an audit row. The recipients and whether the notice is also mailed stay where they are (Matrix, Mail kinds).
 */
export function ExpiryRadar() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useExpiryRadar(), save = useSaveExpiryRadar();
  const [f, setF] = useState<{ enabled: boolean; rows: Row[]; contract: ExpiryRadarContractPayments; ends: ExpiryRadarDelegationEnds } | null>(null);
  const [draft, setDraft] = useState<Record<number, string>>({});
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the page keeps its own Save button
  const inShell = useSettingsPageBar({ dirty: f !== null, saving: save.isPending, saveDisabled: (f !== null && (f.rows.some((r, i) => f.rows.findIndex((x) => x.register_key === r.register_key && x.field === r.field) !== i) || f.rows.some((r) => r.lead_days.length < 1 || !r.field))), saveTestId: 'radar-save', onSave: () => setOpen(true), onDiscard: () => { setF(null); setDraft({}); } });
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="radar-error">{errText(q.error, t)}</p>;
  if (!q.data) return <LoadingSkeleton rows={3} testid="expiry-loading" />;
  const cands = q.data.candidates;
  const ar = i18n.language === 'ar';
  const v = f ?? { enabled: q.data.enabled, rows: q.data.registers.map((r) => ({ register_key: r.register_key, field: r.field, lead_days: [...r.lead_days], enabled: r.enabled ?? true, recipients: r.recipients ?? 'matrix', repeat_days: r.repeat_days ?? 0, overdue_days: r.overdue_days ?? 0 })), contract: { enabled: q.data.contract_payments.enabled, lead_days: [...q.data.contract_payments.lead_days] }, ends: { ...q.data.delegation_ends, lead_days: [...q.data.delegation_ends.lead_days] } };
  const regName = (k: string) => { const c = cands.find((x) => x.register_key === k) ?? q.data.registers.find((x) => x.register_key === k); return (ar && c?.name_ar) || c?.name_en || k; };
  const fieldsOf = (k: string) => cands.find((c) => c.register_key === k)?.fields ?? [];
  const fieldName = (k: string, code: string) => { const x = fieldsOf(k).find((y) => y.code === code); return (ar && x?.label_ar) || x?.label_en || code; };
  const setRow = (i: number, patch: Partial<Row>) => setF({ ...v, rows: v.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const unused = (c: { register_key: string; fields: { code: string }[] }) => c.fields.filter((x) => !v.rows.some((r) => r.register_key === c.register_key && r.field === x.code));
  const free = cands.filter((c) => unused(c).length > 0);
  const addRow = (k: string) => { const c = cands.find((x) => x.register_key === k); if (c) setF({ ...v, rows: [...v.rows, { register_key: k, field: unused(c)[0]!.code, lead_days: [30, 14, 7], enabled: false, recipients: 'matrix', repeat_days: 0, overdue_days: 0 }] }); };
  const addLead = (i: number) => {
    const n = Number(draft[i]);
    const r = v.rows[i]!;
    if (!Number.isInteger(n) || n < 1 || n > 365 || r.lead_days.includes(n) || r.lead_days.length >= MAX_LEADS) return;
    setRow(i, { lead_days: [...r.lead_days, n].sort((a, b) => a - b) });
    setDraft({ ...draft, [i]: '' });
  };
  const id = (r: Row, i: number) => (v.rows.findIndex((x) => x.register_key === r.register_key) === i ? r.register_key : `${r.register_key}-${r.field}`);
  const dup = v.rows.some((r, i) => v.rows.findIndex((x) => x.register_key === r.register_key && x.field === r.field) !== i);
  const dirty = f !== null;
  const invalid = dup || v.rows.some((r) => r.lead_days.length < 1 || !r.field) || v.contract.lead_days.length < 1 || v.ends.lead_days.length < 1;
  return (
    <div className="space-y-4" data-testid="page-expiry-radar">
      <UnsavedGuard scope="settings" dirty={dirty} label={t('ui.guard_settings')} />
      <section className="card space-y-3 p-4">
        <div>
          <h2 className="font-bold">{t('radar.title')}</h2>
          <p className="text-sm text-mute">{t('radar.note')}</p>
        </div>
        {q.data.updated_by && q.data.updated_at && <p className="text-xs text-mute" data-testid="radar-last-changed">{t('radar.last_changed', { name: q.data.updated_by.display_name, when: fmtDateTime(q.data.updated_at, i18n.language) })}</p>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="radar-enabled" checked={v.enabled} onChange={(e) => setF({ ...v, enabled: e.target.checked })} />{t('radar.enabled')}</label>
        <FieldErr errs={errs} path="/enabled" />
        {v.rows.length === 0 && <p className="text-sm text-mute" data-testid="radar-empty">{t('radar.empty')}</p>}
        <ul className="space-y-3">
          {v.rows.map((r, i) => (
            <li key={`${r.register_key}#${r.field}`} className="space-y-2 rounded-md border border-line p-3" data-testid={`radar-row-${id(r, i)}`}>
              <div className="flex flex-wrap items-center gap-3">
                <b className="min-w-40"><bdi>{regName(r.register_key)}</bdi></b>
                <label className="flex items-center gap-2 text-sm">{t('radar.field')}
                  <select className="input" data-testid={`radar-field-${id(r, i)}`} value={r.field} onChange={(e) => setRow(i, { field: e.target.value })}>
                    {!fieldsOf(r.register_key).some((x) => x.code === r.field) && <option value={r.field}>{r.field}</option>}
                    {fieldsOf(r.register_key).map((x) => <option key={x.code} value={x.code}>{(ar && x.label_ar) || x.label_en}</option>)}
                  </select>
                </label>
                <label className="flex items-center gap-2 text-sm" title={t('radar.on_hint')}>
                  <input type="checkbox" data-testid={`radar-on-${id(r, i)}`} checked={r.enabled ?? true} onChange={(e) => setRow(i, { enabled: e.target.checked })} />{t('radar.on')}
                </label>
                <label className="flex items-center gap-2 text-sm">{t('radar.recipients')}
                  <select className="input" data-testid={`radar-recipients-${id(r, i)}`} title={t('radar.recipients_hint')} value={r.recipients ?? 'matrix'} onChange={(e) => setRow(i, { recipients: e.target.value as 'matrix' | 'responsible' | 'both' })}>
                    <option value="matrix">{t('radar.rec_matrix')}</option>
                    <option value="responsible">{t('radar.rec_responsible')}</option>
                    <option value="both">{t('radar.rec_both')}</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 text-sm" title={t('radar.repeat_hint')}>{t('radar.repeat')}
                  <input type="number" min={0} max={365} className="input w-20" data-testid={`radar-repeat-${id(r, i)}`} value={r.repeat_days ?? 0} onChange={(e) => setRow(i, { repeat_days: Math.max(0, Math.min(365, Math.trunc(Number(e.target.value) || 0))) })} />
                </label>
                <label className="flex items-center gap-2 text-sm" title={t('radar.overdue_hint')}>{t('radar.overdue')}
                  <input type="number" min={0} max={365} className="input w-20" data-testid={`radar-overdue-${id(r, i)}`} value={r.overdue_days ?? 0} onChange={(e) => setRow(i, { overdue_days: Math.max(0, Math.min(365, Math.trunc(Number(e.target.value) || 0))) })} />
                </label>
                <span className="flex-1" />
                <Tip text={t('radar.remove_hint', { name: regName(r.register_key) })}>
                  <button type="button" className="btn px-2" aria-label={t('radar.remove_hint', { name: regName(r.register_key) })} data-testid={`radar-remove-${id(r, i)}`}
                    onClick={() => setF({ ...v, rows: v.rows.filter((_, j) => j !== i) })}><Trash2 size={16} /></button>
                </Tip>
              </div>
              <FieldErr errs={errs} path={`/registers/${i}/field`} />
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">{t('radar.lead')}</span>
                {r.lead_days.map((d) => (
                  <span key={d} className="chip bg-card2 gap-1" data-testid={`radar-lead-${id(r, i)}-${d}`}>
                    {t('radar.days', { count: d })}
                    <Tip text={t('radar.lead_remove_hint', { days: d })}>
                      <button type="button" className="inline-flex" aria-label={t('radar.lead_remove_hint', { days: d })} onClick={() => setRow(i, { lead_days: r.lead_days.filter((x) => x !== d) })}><X size={12} /></button>
                    </Tip>
                  </span>
                ))}
                {r.lead_days.length < MAX_LEADS && (
                  <span className="inline-flex items-center gap-1">
                    <input type="number" min={1} max={365} className="input w-20" aria-label={t('radar.lead_add_label')} data-testid={`radar-lead-input-${id(r, i)}`} value={draft[i] ?? ''}
                      onChange={(e) => setDraft({ ...draft, [i]: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLead(i); } }} />
                    <Tip text={t('radar.lead_add_hint')}>
                      <button type="button" className="btn px-2" aria-label={t('radar.lead_add_hint')} data-testid={`radar-lead-add-${id(r, i)}`} onClick={() => addLead(i)}><Plus size={14} /></button>
                    </Tip>
                  </span>
                )}
              </div>
              <FieldErr errs={errs} path={`/registers/${i}/lead_days`} />
              <FieldErr errs={errs} path={`/registers/${i}/register_key`} />
              <FieldErr errs={errs} path={`/registers/${i}/overdue_days`} />
              {r.lead_days.length > 0 && <p className="text-xs text-mute" data-testid={`radar-preview-${id(r, i)}`}>{t('radar.preview', { days: r.lead_days.join(', '), field: fieldName(r.register_key, r.field) })}</p>}
            </li>
          ))}
        </ul>
        {free.length > 0 && (
          <label className="flex items-center gap-2 text-sm">{t('radar.add')}
            <select className="input" data-testid="radar-add" value="" onChange={(e) => { if (e.target.value) addRow(e.target.value); }}>
              <option value="">{t('radar.add_pick')}</option>
              {free.map((c) => <option key={c.register_key} value={c.register_key}>{(ar && c.name_ar) || c.name_en}</option>)}
            </select>
          </label>
        )}
        <ul className="space-y-3">
          <ReminderSource id="contract_payments" title={t('radar.contract_payments')} hint={t('radar.contract_payments_hint')} value={v.contract} errs={errs}
            onChange={(contract) => setF({ ...v, contract })} />
          <ReminderSource id="delegation_ends" title={t('radar.delegation_ends')} hint={t('radar.delegation_ends_hint')} value={v.ends} errs={errs}
            onChange={(ends) => setF({ ...v, ends: { ...v.ends, ...ends } })} />
        </ul>
        <div className="flex flex-wrap items-center gap-4 text-sm" data-testid="radar-ends-toggles">
          {(['roles', 'delegations', 'groups'] as const).map((k) => (
            <label key={k} className="flex items-center gap-2">
              <input type="checkbox" data-testid={`radar-ends-${k}`} checked={v.ends[k]} onChange={(e) => setF({ ...v, ends: { ...v.ends, [k]: e.target.checked } })} />
              {t(`radar.ends_${k}`)}
            </label>
          ))}
        </div>
        {dup && <p role="alert" className="text-sm text-lateInk" data-testid="radar-dup">{t('radar.dup')}</p>}
        <FieldErr errs={errs} path="/registers" />
        <div className="flex gap-2">
          {!inShell && <button className="btn btn-accent" data-testid="radar-save" disabled={!dirty || invalid} onClick={() => setOpen(true)}>{t('common.save')}</button>}
          {dirty && <button className="btn" data-testid="radar-reset" onClick={() => { setF(null); setDraft({}); }}>{t('radar.undo')}</button>}
        </div>
      </section>
      <ExpiryList />
      <OtherReminders />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="radar-dialog" title={t('radar.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: q.data.version, enabled: v.enabled, registers: v.rows, contract_payments: v.contract, delegation_ends: v.ends, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); setDraft({}); } })} />
      )}
    </div>
  );
}
