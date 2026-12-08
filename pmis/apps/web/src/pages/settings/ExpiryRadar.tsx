import { QueryFallback } from '@/components/States';
import { Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useExpiryRadar, useSaveExpiryRadar, type ExpiryRadarInput } from '@/api/expiryRadar';
import { errText, FormDialog } from '@/components/FormDialog';
import { Tip } from '@/components/Tip';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useSettingsPageBar } from './SettingsShell';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { fmtDateTime } from '@/lib/time';
import { FieldErr } from './Calendar';
import { ExpiryList } from './ExpiryList';
import { OtherReminders } from './OtherReminders';

type Row = ExpiryRadarInput['registers'][number];
const MAX_LEADS = 6;

/**
 * Settings > Alerts > Expiry radar (migration 0760). The radar (0360) warns the Matrix holders of a register, in the bell, when a date that ends something (permit valid to, lease expiry,
 * equipment due date) is close. This screen edits the one setting it reads: the switch and, for each register, which date field counts and how many days before to warn (up to 6 times).
 * Saved with a reason, If-Match and an audit row. The recipients and whether the notice is also mailed stay where they are (Matrix, Mail kinds).
 */
export function ExpiryRadar() {
  const { t } = useTranslation();
  const q = useExpiryRadar();
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="radar-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="radar-loading" />;
  return <ExpiryRadarForm data={q.data} />;
}

function ExpiryRadarForm({ data }: { data: NonNullable<ReturnType<typeof useExpiryRadar>['data']> }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const save = useSaveExpiryRadar();
  const [f, setF] = useState<{ enabled: boolean; rows: Row[] } | null>(null);
  const [draft, setDraft] = useState<Record<number, string>>({});
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  const cands = data.candidates;
  const ar = i18n.language === 'ar';
  const v = f ?? { enabled: data.enabled, rows: data.registers.map((r) => ({ register_key: r.register_key, field: r.field, lead_days: [...r.lead_days], enabled: r.enabled ?? true, recipients: r.recipients ?? 'matrix', repeat_days: r.repeat_days ?? 0, overdue_days: r.overdue_days ?? 0 })) };
  const regName = (k: string) => { const c = cands.find((x) => x.register_key === k) ?? data.registers.find((x) => x.register_key === k); return (ar && c?.name_ar) || c?.name_en || k; };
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
  const invalid = dup || v.rows.some((r) => r.lead_days.length < 1 || !r.field);
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the page keeps its own buttons
  const inShell = useSettingsPageBar({ dirty, saving: save.isPending, saveDisabled: invalid, saveTestId: 'radar-save', onSave: () => setOpen(true), onDiscard: () => { setF(null); setDraft({}); } });
  return (
    <div className="space-y-4" data-testid="page-expiry-radar">
      <UnsavedGuard scope="settings" dirty={dirty} label={t('ui.guard_settings')} />
      <section className="card space-y-3 p-4">
        <div>
          <h2 className="font-bold">{t('radar.title')}</h2>
          <p className="text-sm text-mute">{t('radar.note')}</p>
        </div>
        {data.updated_by && data.updated_at && <p className="text-xs text-mute" data-testid="radar-last-changed">{t('radar.last_changed', { name: data.updated_by.display_name, when: fmtDateTime(data.updated_at, i18n.language) })}</p>}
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
        {dup && <p role="alert" className="text-sm text-lateInk" data-testid="radar-dup">{t('radar.dup')}</p>}
        <FieldErr errs={errs} path="/registers" />
        {inShell ? null : <div className="flex gap-2">
          <button className="btn btn-accent" data-testid="radar-save" disabled={!dirty || invalid} onClick={() => setOpen(true)}>{t('common.save')}</button>
          {dirty && <button className="btn" data-testid="radar-reset" onClick={() => { setF(null); setDraft({}); }}>{t('radar.undo')}</button>}
        </div>}
      </section>
      <ExpiryList />
      <OtherReminders />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="radar-dialog" title={t('radar.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: data.version, enabled: v.enabled, registers: v.rows, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); setDraft({}); } })} />
      )}
    </div>
  );
}
