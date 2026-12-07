import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardList, Plus, ShieldCheck, X } from 'lucide-react';
import { usePicker } from '@/api/sites';
import { useSession } from '@/api/hooks';
import type { RegisterRecord, UserPickerItem } from '@/api/types';
import { ApiError } from '@/api/client';
import {
  useAdvancedOps,
  useCloseIncidentInvestigation,
  useIncidentInvestigation,
  useSaveIncidentCapa,
  useSaveIncidentInvestigation,
  type CapaAction,
  type CapaStatus,
  type IncidentInvestigation as Investigation,
  type InvestigationMethod,
} from '@/api/advancedOps';

/**
 * GAP2-09 (migrations 9120 + 8930): the structured investigation of an incident record: method,
 * timeline, contributing factors and root cause, CAPA actions with verification, closure under the
 * refusal rules, all inside the incident record drawer. Rendered only while the
 * `advanced_ops.incident_investigation` area switch is on (off by default).
 */
const METHODS: InvestigationMethod[] = ['five_whys', 'fishbone', 'fault_tree', 'timeline'];
const CAPA_STATUSES: CapaStatus[] = ['open', 'in_progress', 'done', 'verified', 'cancelled'];
type TimelineRow = { at: string; event_en: string };

function UserPick({ value, onPick, testid }: { value: UserPickerItem | null; onPick: (u: UserPickerItem | null) => void; testid: string }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const users = usePicker(q);
  return (
    <div className="relative">
      {value ? (
        <span className="chip inline-flex items-center gap-1" data-testid={`${testid}-value`}>
          {value.display_name}
          <button type="button" className="btn min-h-6 min-w-6 px-1 py-0" aria-label={t('incidentInv.pick_clear')} data-testid={`${testid}-clear`} onClick={() => onPick(null)}><X size={12} /></button>
        </span>
      ) : (
        <>
          <input className="input" data-testid={testid} placeholder={t('incidentInv.pick_search')} value={q} onChange={(e) => setQ(e.target.value)} />
          {q.trim().length >= 2 && (
            <ul className="absolute z-10 mt-1 max-h-40 w-full overflow-auto rounded-md border border-line bg-card shadow" data-testid={`${testid}-results`}>
              {(users.data ?? []).map((u) => (
                <li key={u.id}>
                  <button type="button" className="block w-full px-3 py-2 text-start hover:bg-card2" data-testid={`${testid}-opt-${u.id}`}
                    onClick={() => { onPick(u); setQ(''); }}>{u.display_name}{u.employee_id ? ` (${u.employee_id})` : ''}</button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

export function IncidentInvestigation({ record, canEdit }: { record: RegisterRecord; canEdit: boolean }) {
  const { t } = useTranslation();
  const { data: session } = useSession();
  const ops = useAdvancedOps();
  const area = ops.data?.config.incident_investigation;
  const enabled = !!area?.enabled;
  const requireVerification = area?.require_capa_verification !== false;
  const entityId = record.entity_id as string;
  const q = useIncidentInvestigation(entityId, enabled);
  const save = useSaveIncidentInvestigation(entityId);
  const saveCapa = useSaveIncidentCapa(entityId);
  const close = useCloseIncidentInvestigation(entityId);

  const inv: Investigation | null = q.data?.investigation ?? null;
  const capa: CapaAction[] = q.data?.capa ?? [];
  const closed = inv?.status === 'closed';

  // Form values derive from the server row plus the edits of the current load (no effect):
  // a refetch (new dataUpdatedAt) drops the edits and re-derives from the fresh row.
  interface FormValues {
    method: InvestigationMethod; lead: UserPickerItem | null; due: string; rcCat: string; rc: string;
    factors: string[]; timeline: TimelineRow[];
    capaDraft: Record<string, { status: CapaStatus; eff: string }>;
  }
  const fromServer = (x: Investigation | null, list: CapaAction[]): FormValues => ({
    method: x?.method ?? 'five_whys', lead: null, due: x?.due_date ?? '',
    rcCat: x?.root_cause_category ?? '', rc: x?.root_cause ?? '',
    factors: (x?.contributing_factors as string[] | undefined) ?? [],
    timeline: (x?.timeline as TimelineRow[] | undefined) ?? [],
    capaDraft: Object.fromEntries(list.map((c) => [c.id, { status: c.status, eff: c.effectiveness_check ?? '' }])),
  });
  const [edits, setEdits] = useState<{ stamp: number; values: FormValues } | null>(null);
  const values = edits && edits.stamp === q.dataUpdatedAt ? edits.values : fromServer(inv, capa);
  const setValues = (patch: Partial<FormValues>) => setEdits({ stamp: q.dataUpdatedAt, values: { ...values, ...patch } });
  const { method, lead, due, rcCat, rc, factors, timeline, capaDraft } = values;
  const setMethod = (v: InvestigationMethod) => setValues({ method: v });
  const setLead = (v: UserPickerItem | null) => setValues({ lead: v });
  const setDue = (v: string) => setValues({ due: v });
  const setRcCat = (v: string) => setValues({ rcCat: v });
  const setRc = (v: string) => setValues({ rc: v });
  const setFactors = (v: string[]) => setValues({ factors: v });
  const setTimeline = (v: TimelineRow[]) => setValues({ timeline: v });
  const setCapaDraft = (v: Record<string, { status: CapaStatus; eff: string }>) => setValues({ capaDraft: v });
  const [factorInput, setFactorInput] = useState('');
  const [tlAt, setTlAt] = useState('');
  const [tlEvent, setTlEvent] = useState('');
  const [reason, setReason] = useState('');
  const [capaKind, setCapaKind] = useState<'corrective' | 'preventive'>('corrective');
  const [capaEn, setCapaEn] = useState('');
  const [capaAr, setCapaAr] = useState('');
  const [capaOwner, setCapaOwner] = useState<UserPickerItem | null>(null);
  const [capaDue, setCapaDue] = useState('');
  const [closeReason, setCloseReason] = useState('');

  if (!enabled) return null;

  const errText = (e: unknown) => (e instanceof ApiError ? e.message : e ? String(e) : '');
  const actionError = errText(save.error ?? saveCapa.error ?? close.error);

  const openInvestigation = () => save.mutate({ incident_entity_id: entityId, method: 'five_whys', status: 'investigating', reason: reason || undefined });
  const saveInvestigation = () => save.mutate({
    incident_entity_id: entityId, method, lead_id: lead?.id ?? inv?.lead_id ?? null,
    root_cause_category: rcCat || null, root_cause: rc || null,
    contributing_factors: factors, timeline, due_date: due || null, reason: reason || undefined,
  });
  const addCapa = () => {
    if (!inv || !capaEn.trim()) return;
    saveCapa.mutate({
      investigation_id: inv.id, kind: capaKind, action_en: capaEn.trim(), action_ar: capaAr.trim() || null,
      owner_id: capaOwner?.id ?? null, due_date: capaDue || null, reason: reason || undefined,
    }, { onSuccess: () => { setCapaEn(''); setCapaAr(''); setCapaOwner(null); setCapaDue(''); } });
  };
  const saveCapaRow = (c: CapaAction) => {
    const d = capaDraft[c.id] ?? { status: c.status, eff: c.effectiveness_check ?? '' };
    saveCapa.mutate({
      id: c.id, investigation_id: c.investigation_id, kind: c.kind, action_en: c.action_en,
      action_ar: c.action_ar, owner_id: c.owner_id, due_date: c.due_date, status: d.status,
      effectiveness_check: d.eff || null, reason: reason || undefined,
    });
  };

  const openCapas = capa.filter((c) => c.status === 'open' || c.status === 'in_progress').length;
  const doneCapas = capa.filter((c) => c.status === 'done').length;
  const liveCapas = capa.filter((c) => c.status !== 'cancelled').length;
  const blockers: string[] = [];
  if (inv) {
    if ((inv.root_cause ?? '').trim().length < 3 && rc.trim().length < 3) blockers.push(t('incidentInv.close_blocked_root'));
    if (openCapas > 0) blockers.push(t('incidentInv.close_blocked_capa_open'));
    if (requireVerification && (doneCapas > 0 || liveCapas === 0)) blockers.push(t('incidentInv.close_blocked_capa_verify'));
    if (inv.lead_id && inv.lead_id === session?.user?.id) blockers.push(t('incidentInv.close_blocked_own'));
  }

  return (
    <section className="rounded-md bg-card2 p-3 text-sm" data-testid="incident-inv" aria-label={t('incidentInv.title')}>
      <div className="mb-1 flex flex-wrap items-center gap-2 font-semibold">
        <ClipboardList size={14} />{t('incidentInv.title')}
        {inv && <span className={`chip ${closed ? 'bg-doneBg text-doneInk' : 'bg-openBg text-openInk'}`} data-testid="incident-inv-status">{t(`incidentInv.status_${inv.status}`)}</span>}
      </div>
      {q.isLoading && <p className="text-mute" data-testid="incident-inv-loading">{t('loading')}</p>}
      {q.isError && <p className="text-lateInk" data-testid="incident-inv-load-error">{t('incidentInv.error_load')}</p>}
      {q.data && !inv && !q.isLoading && (
        <div data-testid="incident-inv-empty">
          <p className="text-mute">{t('incidentInv.empty')}</p>
          {canEdit && (
            <button type="button" className="btn btn-primary mt-2" data-testid="incident-inv-open" disabled={save.isPending} onClick={openInvestigation}>
              <Plus size={16} />{t('incidentInv.open')}
            </button>
          )}
        </div>
      )}
      {inv && (
        <div className="space-y-3">
          {closed && (
            <p className="rounded-md bg-doneBg p-2 text-doneInk" data-testid="incident-inv-closed-banner">
              <ShieldCheck size={14} className="me-1 inline" />{t('incidentInv.closed_banner', { date: inv.closed_at?.slice(0, 10) ?? '' })}
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">{t('incidentInv.method')}
              <select className="input mt-1" data-testid="incident-inv-method" value={method} disabled={closed || !canEdit} onChange={(e) => setMethod(e.target.value as InvestigationMethod)}>
                {METHODS.map((m) => <option key={m} value={m}>{t(`incidentInv.method_${m}`)}</option>)}
              </select>
            </label>
            <label className="block">{t('incidentInv.due_date')}
              <input type="date" className="input mt-1" data-testid="incident-inv-due" value={due} disabled={closed || !canEdit} onChange={(e) => setDue(e.target.value)} />
            </label>
            <div>{t('incidentInv.lead')}
              <div className="mt-1">{closed || !canEdit ? <span data-testid="incident-inv-lead-ro">{lead?.display_name ?? inv.lead_name ?? '—'}</span> : <UserPick value={lead} onPick={setLead} testid="incident-inv-lead" />}</div>
            </div>
            <label className="block">{t('incidentInv.root_cause_category')}
              <input className="input mt-1" data-testid="incident-inv-rc-cat" value={rcCat} disabled={closed || !canEdit} onChange={(e) => setRcCat(e.target.value)} />
            </label>
          </div>
          <label className="block">{t('incidentInv.root_cause')}
            <textarea className="input mt-1 min-h-16" data-testid="incident-inv-rc" value={rc} disabled={closed || !canEdit} onChange={(e) => setRc(e.target.value)} />
          </label>
          <div>
            <div className="mb-1 font-semibold">{t('incidentInv.factors')}</div>
            <ul className="space-y-1">
              {factors.map((f, i) => (
                <li key={i} className="flex items-center gap-2" data-testid={`incident-inv-factor-${i}`}>
                  <span className="flex-1">{f}</span>
                  {!closed && canEdit && <button type="button" className="btn min-h-6 min-w-6 px-1 py-0" aria-label={t('incidentInv.factor_remove')} data-testid={`incident-inv-factor-del-${i}`} onClick={() => setFactors(factors.filter((_, j) => j !== i))}><X size={12} /></button>}
                </li>
              ))}
            </ul>
            {!closed && canEdit && (
              <div className="mt-1 flex gap-2">
                <input className="input flex-1" data-testid="incident-inv-factor-input" placeholder={t('incidentInv.factor_placeholder')} value={factorInput} onChange={(e) => setFactorInput(e.target.value)} />
                <button type="button" className="btn" data-testid="incident-inv-factor-add" disabled={!factorInput.trim()} onClick={() => { setFactors([...factors, factorInput.trim()]); setFactorInput(''); }}><Plus size={14} />{t('incidentInv.factor_add')}</button>
              </div>
            )}
          </div>
          <div>
            <div className="mb-1 font-semibold">{t('incidentInv.timeline')}</div>
            <ul className="space-y-1">
              {timeline.map((row, i) => (
                <li key={i} className="flex items-center gap-2" data-testid={`incident-inv-tl-${i}`}>
                  <span className="text-mute">{row.at}</span><span className="flex-1">{row.event_en}</span>
                  {!closed && canEdit && <button type="button" className="btn min-h-6 min-w-6 px-1 py-0" aria-label={t('incidentInv.timeline_remove')} data-testid={`incident-inv-tl-del-${i}`} onClick={() => setTimeline(timeline.filter((_, j) => j !== i))}><X size={12} /></button>}
                </li>
              ))}
            </ul>
            {!closed && canEdit && (
              <div className="mt-1 flex flex-wrap gap-2">
                <input type="date" className="input" data-testid="incident-inv-tl-at" value={tlAt} onChange={(e) => setTlAt(e.target.value)} />
                <input className="input flex-1" data-testid="incident-inv-tl-event" placeholder={t('incidentInv.timeline_event')} value={tlEvent} onChange={(e) => setTlEvent(e.target.value)} />
                <button type="button" className="btn" data-testid="incident-inv-tl-add" disabled={!tlAt || !tlEvent.trim()} onClick={() => { setTimeline([...timeline, { at: tlAt, event_en: tlEvent.trim() }]); setTlAt(''); setTlEvent(''); }}><Plus size={14} />{t('incidentInv.timeline_add')}</button>
              </div>
            )}
          </div>
          <div>
            <div className="mb-1 font-semibold">{t('incidentInv.capa')}</div>
            {capa.length === 0 && <p className="text-mute" data-testid="incident-inv-capa-empty">{t('incidentInv.capa_empty')}</p>}
            <ul className="space-y-2">
              {capa.map((c) => {
                const d = capaDraft[c.id] ?? { status: c.status, eff: c.effectiveness_check ?? '' };
                return (
                  <li key={c.id} className="rounded-md border border-line p-2" data-testid={`incident-inv-capa-row-${c.id}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="chip" data-testid={`incident-inv-capa-kind-${c.id}`}>{t(`incidentInv.capa_kind_${c.kind}`)}</span>
                      <span className="flex-1">{c.action_en}</span>
                      {c.owner_name && <span className="text-mute" data-testid={`incident-inv-capa-owner-${c.id}`}>{c.owner_name}</span>}
                      {c.due_date && <span className="text-mute" data-testid={`incident-inv-capa-due-${c.id}`}>{c.due_date}</span>}
                    </div>
                    {c.action_ar && <p className="mt-1 text-mute" dir="rtl">{c.action_ar}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <select className="input" data-testid={`incident-inv-capa-status-${c.id}`} value={d.status} disabled={closed || !canEdit}
                        onChange={(e) => setCapaDraft({ ...capaDraft, [c.id]: { ...d, status: e.target.value as CapaStatus } })}>
                        {CAPA_STATUSES.map((s) => <option key={s} value={s}>{t(`incidentInv.capa_status_${s}`)}</option>)}
                      </select>
                      <input className="input flex-1" data-testid={`incident-inv-capa-eff-${c.id}`} placeholder={t('incidentInv.capa_effectiveness')} value={d.eff} disabled={closed || !canEdit}
                        onChange={(e) => setCapaDraft({ ...capaDraft, [c.id]: { ...d, eff: e.target.value } })} />
                      {!closed && canEdit && <button type="button" className="btn" data-testid={`incident-inv-capa-save-${c.id}`} disabled={saveCapa.isPending} onClick={() => saveCapaRow(c)}>{t('incidentInv.save')}</button>}
                    </div>
                  </li>
                );
              })}
            </ul>
            {!closed && canEdit && (
              <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="incident-inv-capa-form">
                <select className="input" data-testid="incident-inv-capa-kind" value={capaKind} onChange={(e) => setCapaKind(e.target.value as 'corrective' | 'preventive')}>
                  <option value="corrective">{t('incidentInv.capa_kind_corrective')}</option>
                  <option value="preventive">{t('incidentInv.capa_kind_preventive')}</option>
                </select>
                <input className="input min-w-40 flex-1" data-testid="incident-inv-capa-en" placeholder={t('incidentInv.capa_action_en')} value={capaEn} onChange={(e) => setCapaEn(e.target.value)} />
                <input className="input min-w-40 flex-1" data-testid="incident-inv-capa-ar" placeholder={t('incidentInv.capa_action_ar')} dir="rtl" value={capaAr} onChange={(e) => setCapaAr(e.target.value)} />
                <UserPick value={capaOwner} onPick={setCapaOwner} testid="incident-inv-capa-owner" />
                <input type="date" className="input" data-testid="incident-inv-capa-due" value={capaDue} onChange={(e) => setCapaDue(e.target.value)} />
                <button type="button" className="btn" data-testid="incident-inv-capa-add" disabled={!capaEn.trim() || saveCapa.isPending} onClick={addCapa}><Plus size={14} />{t('incidentInv.capa_add')}</button>
              </div>
            )}
          </div>
          {canEdit && !closed && (
            <div className="flex flex-wrap items-center gap-2">
              <input className="input min-w-40 flex-1" data-testid="incident-inv-reason" placeholder={t('incidentInv.reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
              <button type="button" className="btn btn-primary" data-testid="incident-inv-save" disabled={save.isPending} onClick={saveInvestigation}>{t('incidentInv.save')}</button>
            </div>
          )}
          {canEdit && !closed && (
            <div className="rounded-md border border-line p-2">
              {blockers.length > 0 && (
                <ul className="mb-2 list-inside list-disc text-lateInk" data-testid="incident-inv-blockers">
                  {blockers.map((b) => <li key={b}>{b}</li>)}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <input className="input min-w-40 flex-1" data-testid="incident-inv-close-reason" placeholder={t('incidentInv.reason')} value={closeReason} onChange={(e) => setCloseReason(e.target.value)} />
                <button type="button" className="btn btn-primary" data-testid="incident-inv-close" disabled={blockers.length > 0 || close.isPending}
                  onClick={() => close.mutate({ investigation_id: inv.id, reason: closeReason || undefined })}>{t('incidentInv.close')}</button>
              </div>
            </div>
          )}
          {actionError && <p className="text-lateInk" data-testid="incident-inv-error">{actionError}</p>}
        </div>
      )}
    </section>
  );
}
