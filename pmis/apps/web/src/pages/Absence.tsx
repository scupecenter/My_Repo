import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAbsences, useAlerts, useCreateAbsence, useDeleteAbsence, useReassign } from '@/api/admin';
import { useMe } from '@/api/hooks';
import { useFixedListCodes } from '@/api/lists';
import { useActOnBehalf } from '@/api/settings';
import type { Absence as AbsenceT, ReassignmentAlert, UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PeoplePicker } from '@/components/PeoplePicker';
import { useAssignSuggestTask } from '@/api/settings';
import { PersonTag } from '@/components/PersonTag';
import { useToast } from '@/components/Toast';
import { canReassign } from '@/lib/x';
import { DateInput } from '@/components/DateInput';

// 0.15.849 (B-025): the kinds come from the fixed-code list AbsenceKind (Settings > Registers > Lists); this row is the fallback until it loads.
const KINDS_FALLBACK = ['annual', 'sick', 'emergency', 'other'];
export type Decision = 'reassign' | 'act_on_behalf' | 'keep';
type Scope = 'task' | 'site' | 'person';

/** B12b choice 3: the lead performs the current level through POST /tasks/{id}/act-on-behalf (reason mandatory). */
function ActDialog({ alert, onClose }: { alert: ReassignmentAlert; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const m = useActOnBehalf();
  const st = alert.task.state;
  const [action, setAction] = useState<'submit' | 'review' | 'approve' | 'reject'>(st === 'in_approval' ? 'approve' : st === 'in_review' ? 'review' : 'submit');
  const [note, setNote] = useState('');
  return (
    <FormDialog open onClose={onClose} testid="cover-dialog" title={t('cover.decision_act_on_behalf')} disabled={action === 'reject' && !note.trim()} busy={m.isPending} error={m.isError ? errText(m.error, t) : null}
      submitLabel={t('cover.do_act_on_behalf')}
      onSubmit={(reason) => m.mutate({ taskId: alert.task.id, version: alert.task.version, body: { action, level: alert.task.current_level ?? 1, reason, ...(action === 'reject' ? { note: note.trim() } : {}) } }, { onSuccess: () => { toast(t('cover.done', { count: 1 })); onClose(); } })}>
      <label className="block text-sm font-semibold">{t('cover.action')}
        <select className="input mt-1 font-normal" data-testid="cover-action" value={action} onChange={(e) => setAction(e.target.value as typeof action)}>
          {(['submit', 'review', 'approve', 'reject'] as const).map((a) => <option key={a} value={a}>{t(`cover.action_${a}`)}</option>)}</select></label>
      {action === 'reject' && <label className="block text-sm font-semibold">{t('cover.note')}<input className="input mt-1 font-normal" data-testid="cover-note" value={note} onChange={(e) => setNote(e.target.value)} /></label>}
      <p className="rounded-md bg-card2 p-2 text-sm text-mute" data-testid="cover-sla-note">{t('cover.on_behalf_note')}</p>
    </FormDialog>
  );
}


/** Smart dispatch suggestion (contract 0.15.827, migration 2070): who this level should go to, ranked by skill (the task's capacity-plan
 * effort skill against `dispatch.skills`) then lightest open load; the first is flagged suggested. A suggestion never assigns - it only
 * fills the picker; the lead still decides with a reason. */
function SuggestPick({ task, onPick }: { task: ReassignmentAlert['task']; onPick: (u: UserPickerItem) => void }) {
  const { t } = useTranslation();
  const kind = task.ball_in_court?.level_kind ?? null;
  const suggest = useAssignSuggestTask(kind ? task.id : null, kind);
  if (!kind) return null;
  const list = suggest.data?.candidates ?? [];
  return (
    <div className="mt-2" data-testid="suggest">
      {suggest.data?.task_skill && <p className="text-xs text-mute" data-testid="suggest-skill">{t('cover.suggest_skill', { skill: suggest.data.task_skill })}</p>}
      {suggest.data && list.length === 0 && <p className="text-xs text-mute" data-testid="suggest-empty">{t('cover.suggest_empty')}</p>}
      {list.length > 0 && (
        <ul className="card mt-1 max-h-40 overflow-y-auto" data-testid="suggest-list">
          {list.map((c) => (
            <li key={c.user_id}>
              <button type="button" className="flex w-full items-center justify-between gap-2 px-2 py-1 text-start hover:bg-card2" data-testid={`suggest-pick-${c.user_id}`} onClick={() => onPick({ id: c.user_id, display_name: c.user_name, employee_id: null })}>
                <span className="text-sm">{c.user_name}{c.skill_match ? ` · ${t('cover.suggest_skill_match')}` : ''}</span>
                <span className="text-xs text-mute">{c.suggested ? <b data-testid={`suggest-best-${c.user_id}`}>{t('cover.suggested')}</b> : null} {t('cover.suggest_load', { count: c.open_load })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What a lead decision is about: one task (or its site, or all the person's tasks) of a holder. `personOnly` (the Workload view, X5) offers the person's open tasks only. */
export type CoverTarget = { holder?: ReassignmentAlert['holder']; task?: ReassignmentAlert['task'] };

export function CoverDialog({ alert, decision, onClose, personOnly = false }: { alert: CoverTarget; decision: Decision; onClose: () => void; personOnly?: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const m = useReassign();
  const [scope, setScope] = useState<Scope>(personOnly ? 'person' : 'task');
  const [to, setTo] = useState<UserPickerItem[]>([]);
  const from = alert.holder?.id;
  const hide = (a: ReassignmentAlert) => scope === 'task' ? a.task.id === alert.task?.id : scope === 'site' ? a.task.site_id === alert.task?.site_id && a.holder?.id === from : a.holder?.id === from;
  const req = (reason: string) => ({ scope, decision, reason, ...(scope === 'task' ? { task_id: alert.task?.id } : { from_user_id: from, ...(scope === 'site' ? { site_id: alert.task?.site_id } : {}) }), ...(decision === 'reassign' ? { to_user_id: to[0]?.id } : {}) }) as never;
  return (
    <FormDialog open onClose={onClose} testid="cover-dialog" title={t(`cover.decision_${decision}`)} disabled={decision === 'reassign' && !to.length} busy={m.isPending} error={m.isError ? errText(m.error, t) : null}
      submitLabel={t(`cover.do_${decision}`)} onSubmit={(reason) => m.mutate({ req: req(reason), hide }, { onSuccess: (r) => { toast(t('cover.done', { count: r.done.length })); onClose(); } })}>
      {personOnly
        ? <p className="text-sm" data-testid="cover-person-only">{t('cover.scope_person')}: <b>{alert.holder?.display_name}</b></p>
        : <fieldset data-testid="cover-scope"><legend className="text-sm font-semibold">{t('cover.scope')}</legend>
            <div className="mt-1 flex flex-col gap-1 text-sm">{(['task', 'site', 'person'] as const).map((s) => (
              <label key={s} className="flex items-center gap-2"><input type="radio" name="cover-scope" data-testid={`cover-scope-${s}`} checked={scope === s} onChange={() => setScope(s)} />{t(`cover.scope_${s}`)}</label>))}</div></fieldset>}
      {decision === 'reassign' && <div><b className="text-sm">{t('cover.to')}</b><PeoplePicker id="cover-to" single value={to} onChange={setTo} eligible={scope === 'task' && alert.task ? { task: alert.task.id } : { from, ...(scope === 'site' ? { site: alert.task?.site_id } : {}) }} /><p className="mt-1 text-xs text-mute">{t('cover.eligible_only')}</p>
        {scope === 'task' && alert.task && <SuggestPick task={alert.task} onPick={(u) => setTo([u])} />}</div>}
      <p className="rounded-md bg-card2 p-2 text-sm text-mute" data-testid="cover-sla-note">{t('cover.sla_note')}</p>
    </FormDialog>
  );
}

function AlertList({ cause }: { cause: 'absent' | 'idle' | 'holder_deactivated' }) {
  const { t, i18n } = useTranslation();
  const q = useAlerts(cause);
  const [act, setAct] = useState<null | { alert: ReassignmentAlert; decision: Decision }>(null);
  const items = q.data ?? [];
  return (
    <section className="card p-4" data-testid={`alerts-${cause}`}>
      <h2 className="mb-2 font-bold">{t(`cover.alerts_${cause}`)} <span className="chip bg-card2 text-mute" data-testid={`alerts-count-${cause}`}>{items.length}</span></h2>
      <ul className="divide-y divide-line">
        {items.map((a) => (
          <li key={a.task.id} className="flex flex-wrap items-center gap-2 py-2 text-sm" data-testid={`alert-${a.task.id}`}>
            <span className="min-w-48 flex-1"><b className="mono">{a.task.site_code}</b> {a.task.task_code} · {(i18n.language === 'ar' && a.task.name_ar) || a.task.name_en}</span>
            {a.holder && <PersonTag name={a.holder.display_name} employeeId={a.holder.employee_id} />}
            {a.cause === 'absent' ? <span className="chip bg-lateBg text-lateInk">{t('cover.absent')}</span> : a.cause === 'holder_deactivated' ? <span className="chip bg-lockBg text-lockInk" data-testid={`alert-status-${a.task.id}`}>{t(`holderStatus.${a.holder_account_status ?? 'deactivated'}`)}</span> : <span className="chip bg-waitBg text-waitInk">{t('cover.idle_days', { count: a.idle_working_days ?? 0 })}</span>}
            {(['keep', 'reassign', 'act_on_behalf'] as const).map((d) => <button key={d} className="btn" data-testid={`alert-${d}-${a.task.id}`} onClick={() => setAct({ alert: a, decision: d })}>{t(`cover.decision_${d}`)}</button>)}
          </li>
        ))}
        {q.isSuccess && !items.length && <li className="py-3 text-mute" data-testid={`alerts-empty-${cause}`}>{t('cover.none')}</li>}
      </ul>
      {act && (act.decision === 'act_on_behalf' ? <ActDialog alert={act.alert} onClose={() => setAct(null)} /> : <CoverDialog {...act} onClose={() => setAct(null)} />)}
    </section>
  );
}

export function Absence() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true), list = useAbsences(), create = useCreateAbsence(), del = useDeleteAbsence();
  // the reassign right is stored as overrides.reassign + administer (the server checks it per region on every write)
  const lead = canReassign(me.data);
  const KINDS = useFixedListCodes('AbsenceKind', KINDS_FALLBACK);
  const [kind, setKind] = useState<string>('annual');
  const [who, setWho] = useState<UserPickerItem[]>([]);
  const [from, setFrom] = useState(''), [to, setTo] = useState(''), [note, setNote] = useState('');
  const bad = !from || !to || to < from;
  const submit = () => create.mutate({ kind: kind as AbsenceT['kind'], from_date: from, to_date: to, ...(who[0] ? { user_id: who[0].id } : {}), ...(note ? { note } : {}) }, {
    onSuccess: () => { toast(t('absence.saved')); setFrom(''); setTo(''); setNote(''); setWho([]); },
  });
  return (
    <div data-testid="page-absence" className="space-y-4">
      <div><h1 className="text-2xl font-bold">{t('absence.title')}</h1><p className="text-mute">{t('absence.subtitle')}</p></div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-3 p-4" data-testid="absence-form">
          <h2 className="font-bold">{t('absence.record')}</h2>
          <label className="block text-sm font-semibold">{t('absence.kind')}
            <select className="input mt-1 font-normal" data-testid="absence-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              {KINDS.filter((k) => lead || k === 'annual').map((k) => <option key={k} value={k}>{t(`absence.kind_${k}`)}</option>)}</select></label>
          {lead && <div><b className="text-sm">{t('absence.person')}</b><PeoplePicker id="absence-who" single value={who} onChange={setWho} /><p className="text-xs text-mute">{t('absence.person_hint')}</p></div>}
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm font-semibold">{t('absence.from')}<DateInput className="input mt-1 font-normal" data-testid="absence-from" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="text-sm font-semibold">{t('absence.to')}<DateInput className="input mt-1 font-normal" data-testid="absence-to" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          </div>
          <label className="block text-sm font-semibold">{t('absence.note')}<input className="input mt-1 font-normal" data-testid="absence-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          {create.isError && <p role="alert" className="text-lateInk" data-testid="absence-error">{errText(create.error, t)}</p>}
          <button className="btn btn-accent" data-testid="absence-submit" disabled={bad || create.isPending} onClick={submit}>{t('absence.save')}</button>
        </section>
        <section className="card p-4">
          <h2 className="mb-2 font-bold">{t('absence.list')}</h2>
          <ul className="divide-y divide-line" data-testid="absence-list">
            {(list.data ?? []).map((a: AbsenceT) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 py-2 text-sm" data-testid={`absence-${a.user.employee_id}`}>
                <PersonTag name={a.user.display_name} employeeId={a.user.employee_id} />
                <span className="chip bg-lateBg text-lateInk" data-testid={`absent-badge-${a.user.employee_id}`}>{t('cover.absent')} · {t(`absence.kind_${a.kind}`)}</span>
                <span className="mono text-xs">{a.from_date} → {a.to_date}</span>
                {!!a.open_task_count && <span className="text-mute">{t('absence.open_tasks', { count: a.open_task_count })}</span>}
                <span className="flex-1" />
                <button className="btn" aria-label={t('common.remove')} data-testid={`absence-delete-${a.user.employee_id}`} onClick={() => del.mutate(a, { onError: (e) => toast(errText(e, t), 'err') })}><Trash2 size={14} /></button>
              </li>
            ))}
            {list.isSuccess && !(list.data ?? []).length && <li className="py-3 text-mute">{t('absence.none')}</li>}
          </ul>
        </section>
      </div>
      {lead && <><AlertList cause="holder_deactivated" /><AlertList cause="absent" /><AlertList cause="idle" /></>}
    </div>
  );
}
