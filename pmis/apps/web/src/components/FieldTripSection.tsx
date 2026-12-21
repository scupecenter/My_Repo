import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useRequestTrip, useTripOpen, type TripReason } from '@/api/fleet';
import { usePmoCycleOps, usePmoRequests } from '@/api/dailyPlan';
import type { UserPickerItem } from '@/api/types';
import { ApiError } from '@/api/client';
import { DateInput } from './DateInput';
import { PeoplePicker } from './PeoplePicker';
import { useToast } from './Toast';
import { TripLetterSheet } from './TripLetterSheet';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { PmoAssignmentPanel } from './PmoAssignmentPanel';

const REASONS: TripReason[] = ['installation', 'handover', 'inspection', 'warranty', 'surprise', 'theft', 'other'];

/** The already-open advances and bookings of one selected engineer (the extend-instead prompt, 0.15.803). */
function OpenItems({ siteId, engineer }: { siteId: string; engineer: UserPickerItem }) {
  const { t } = useTranslation();
  const open = useTripOpen(siteId, engineer.id);
  if (!open.data || open.data.length === 0) return null;
  return (
    <div className="rounded border border-line bg-openBg/40 p-2" data-testid={`trip-open-${engineer.id}`}>
      <p className="mb-1 text-xs font-semibold text-mute">{t('trip.open_title', { name: engineer.display_name })}</p>
      {open.data.map((it) => (
        <p key={`${it.kind}-${it.entity_id}`} className="text-xs" data-testid={`trip-open-${engineer.id}-${it.kind}`}>
          {t(`trip.open_${it.kind}`, { label: it.label, state: it.state })}
          {it.amount != null && <span className="mono"> · {new Intl.NumberFormat().format(it.amount)} LYD</span>}
        </p>
      ))}
      <p className="mt-1 text-xs text-mute">
        {t('trip.open_extend')}{' '}
        <Link className="text-link" to="/registers/financial_advances">{t('trip.open_advances')}</Link>
        {' · '}
        <Link className="text-link" to="/registers/car_dispatcher?record_type=booking">{t('trip.open_bookings')}</Link>
      </p>
    </div>
  );
}

/**
 * The reusable "Vehicle / advance" section (0.15.803, migration 0824): request a vehicle and/or an advance from any
 * plan step or visit. Embedded by the Daily Plan row (primary), the task data-entry form and the site page (ad-hoc); the props carry the context:
 * the site, the origin plan step, the picked engineer(s), the dates and the reason. Who may request is decided by the server through the matrix.
 */
export function FieldTripSection({ siteId, siteCode, planDate, regionId, taskId, taskCode, engineer, fromDate, toDate, reason, defaultOpen = false }: {
  siteId: string;
  siteCode?: string;
  planDate?: string;
  regionId?: number;
  taskId?: string | null;
  taskCode?: string | null;
  engineer?: UserPickerItem | null;
  fromDate?: string;
  toDate?: string;
  reason?: TripReason;
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [open, setOpen] = useState(defaultOpen);
  const [engineers, setEngineers] = useState<UserPickerItem[]>(engineer ? [engineer] : []);
  const [from, setFrom] = useState(fromDate ?? '');
  const [to, setTo] = useState(toDate ?? '');
  const [vehicle, setVehicle] = useState(true);
  const [advance, setAdvance] = useState(false);
  const [letter, setLetter] = useState(false);
  const [why, setWhy] = useState<TripReason | ''>(reason ?? '');
  const [note, setNote] = useState('');
  const [assignmentId, setAssignmentId] = useState<string | null>(null);
  const req = useRequestTrip();
  const pmo = usePmoCycleOps();
  const pmoRequests = usePmoRequests();
  const [draftBody, setDraftBody] = useState('');
  useUnsavedGuard({ scope: 'composers', dirty: draftBody.trim().length > 0, label: t('trip.pmo_draft') });
  const [letterText, setLetterText] = useState('');

  const send = () => {
    if (!why || engineers.length === 0 || !from || !to || (!vehicle && !advance && !letter)) return;
    req.mutate(
      { site_id: siteId, task_id: taskId ?? null, engineer_user_ids: engineers.map((e) => e.id), from_date: from, to_date: to, vehicle, advance, letter, reason: why, note: note || null },
      {
        onSuccess: (r) => {
          if (r.site_requests?.length) setAssignmentId(r.site_requests[0].record_id);
          const opened = r.bookings.length + r.advances.length + (r.site_requests?.length ?? 0);
          toast(opened > 0 ? t('trip.sent', { count: opened }) : t('trip.sent_none'), 'ok');
          if (r.existing.length > 0) toast(t('trip.existing', { count: r.existing.length }), 'ok');
        },
        onError: (e: ApiError) => toast(e.message, 'err'),
      },
    );
  };

  return (
    <section className="card p-3" data-testid="field-trip" data-site={siteId} data-task={taskCode ?? ''}>
      <button type="button" className="flex w-full items-center justify-between text-sm font-bold" data-testid="trip-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('trip.title')}
        <span aria-hidden>{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <PeoplePicker id="trip-engineers" value={engineers} onChange={setEngineers} />
          {engineers.map((e) => <OpenItems key={e.id} siteId={siteId} engineer={e} />)}
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-1"><input type="checkbox" data-testid="trip-vehicle" checked={vehicle} onChange={(e) => setVehicle(e.target.checked)} />{t('trip.vehicle')}</label>
            <label className="flex items-center gap-1"><input type="checkbox" data-testid="trip-advance" checked={advance} onChange={(e) => setAdvance(e.target.checked)} />{t('trip.advance')}</label>
            <label className="flex items-center gap-1"><input type="checkbox" data-testid="trip-letter-check" checked={letter} onChange={(e) => setLetter(e.target.checked)} />{t('trip.letter')}</label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DateInput value={from} onChange={(e) => setFrom(e.target.value)} aria-label={t('trip.from')} />
            <DateInput value={to} onChange={(e) => setTo(e.target.value)} aria-label={t('trip.to')} />
            <select className="input w-auto" data-testid="trip-reason" aria-label={t('trip.reason')} value={why} onChange={(e) => setWhy(e.target.value as TripReason)}>
              <option value="">{t('trip.reason_pick')}</option>
              {REASONS.map((r) => <option key={r} value={r}>{t(`trip.reason_${r}`)}</option>)}
            </select>
          </div>
          <input className="input" data-testid="trip-note" aria-label={t('trip.note')} placeholder={t('trip.note')} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn" data-testid="trip-send" disabled={req.isPending || !why || engineers.length === 0 || !from || !to || (!vehicle && !advance && !letter)} onClick={send}>
              {t('trip.send')}
            </button>
            {letter && (
              <button
                type="button"
                className="btn btn-ghost"
                data-testid="trip-letter-print"
                disabled={!why || engineers.length === 0 || !from || !to}
                onClick={() => {
                  document.body.dataset.printLetter = '1';
                  const done = () => { delete document.body.dataset.printLetter; window.removeEventListener('afterprint', done); };
                  window.addEventListener('afterprint', done);
                  window.print();
                }}
              >
                {t('trip.print_letter')}
              </button>
            )}
          </div>
          {letter && why && engineers.length > 0 && from && to && <TripLetterSheet siteId={siteId} engineers={engineers} from={from} to={to} reason={why} />}
          {assignmentId && <PmoAssignmentPanel recordId={assignmentId} />}
          {/* 1078: the remaining request kinds open as Site Requests drafts, prefilled (the register gates the create). */}
          <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="trip-site-requests">
            <span className="text-mute">{t('trip.site_requests')}:</span>
            <Link className="btn btn-ghost px-2 py-1 text-xs" data-testid="trip-open-access"
              to={`/registers/permits_hse?record=new&from=trip&site=${siteId}&site_code=${encodeURIComponent(siteCode ?? '')}&kind=access_permit`}>{t('trip.open_access')}</Link>
            <Link className="btn btn-ghost px-2 py-1 text-xs" data-testid="trip-open-visit"
              to={`/registers/permits_hse?record=new&from=trip&site=${siteId}&site_code=${encodeURIComponent(siteCode ?? '')}&kind=exploratory_visit`}>{t('trip.open_visit')}</Link>
          </div>
          {/* 12527 PMO cycle: declare the plan-row needs; approving the plan generates the unified request to the PMO,
              routed to its specialist. The assignment draft is prepared inside the system; the PMO approves/issues/closes. */}
          {planDate && regionId != null && (
            <div className="space-y-2 rounded border border-line p-2" data-testid="pmo-cycle">
              <p className="text-xs font-semibold">{t('trip.pmo_cycle')}</p>
              <button type="button" className="btn px-2 py-1 text-xs" data-testid="pmo-set-needs"
                disabled={pmo.setNeeds.isPending || engineers.length === 0 || (!vehicle && !advance && !letter)}
                onClick={() => pmo.setNeeds.mutate(
                  { date: planDate, region: regionId, site: siteId, body: { vehicle, advance, assignment: letter, engineer_user_ids: engineers.map((e) => e.id), visit_reason: why || null, from_date: from || planDate, to_date: to || planDate, note: note || null } },
                  { onSuccess: () => toast(t('trip.pmo_needs_saved'), 'ok'), onError: (e: ApiError) => toast(e.message, 'err') })}>
                {t('trip.pmo_set_needs')}
              </button>
              {(pmoRequests.data ?? []).filter((r) => r.site_id === siteId).map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-2 text-xs" data-testid={`pmo-request-${r.id}`}>
                  <span>{t(`trip.pmo_kind_${r.kind}`)} · {t(`trip.pmo_status_${r.status}`, { defaultValue: r.status })} · {r.specialist_role}</span>
                  {r.kind !== 'assignment' && r.status === 'in_preparation' && (
                    <button type="button" className="btn btn-ghost px-2 py-1 text-xs" onClick={() => pmo.transition.mutate({ id: r.id, action: 'complete' }, { onError: (e: ApiError) => toast(e.message, 'err') })}>{t('trip.pmo_complete')}</button>)}
                  {r.kind === 'assignment' && (r.status === 'in_preparation' || r.status === 'ready_to_issue') && (<>
                    <input className="input w-64" data-testid={`pmo-draft-${r.id}`} aria-label={t('trip.pmo_draft')} placeholder={t('trip.pmo_draft')} value={draftBody} onChange={(e) => setDraftBody(e.target.value)} />
                    <button type="button" className="btn btn-ghost px-2 py-1 text-xs" disabled={!draftBody.trim()} onClick={() => pmo.transition.mutate({ id: r.id, action: 'submit_draft', body: draftBody }, { onError: (e: ApiError) => toast(e.message, 'err') })}>{t('trip.pmo_submit_draft')}</button></>)}
                  {r.status === 'ready_to_issue' && !r.approved_at && (
                    <button type="button" className="btn btn-ghost px-2 py-1 text-xs" onClick={() => pmo.transition.mutate({ id: r.id, action: 'approve' }, { onError: (e: ApiError) => toast(e.message, 'err') })}>{t('trip.pmo_approve')}</button>)}
                  {r.status === 'ready_to_issue' && !!r.approved_at && (
                    <button type="button" className="btn btn-ghost px-2 py-1 text-xs" onClick={() => pmo.transition.mutate({ id: r.id, action: 'issue' }, { onError: (e: ApiError) => toast(e.message, 'err') })}>{t('trip.pmo_issue')}</button>)}
                  {(r.status === 'executed' || r.status === 'issued') && (
                    <button type="button" className="btn btn-ghost px-2 py-1 text-xs" onClick={() => pmo.transition.mutate({ id: r.id, action: 'close' }, { onError: (e: ApiError) => toast(e.message, 'err') })}>{t('trip.pmo_close')}</button>)}
                  {r.kind === 'assignment' && (r.status === 'issued' || r.status === 'closed_pmo') && (
                    <button type="button" className="btn btn-ghost px-2 py-1 text-xs" onClick={() => pmo.letter.mutate(r.id, { onSuccess: (l) => { setLetterText(l.letter_text); window.print(); }, onError: (e: ApiError) => toast(e.message, 'err') })}>{t('trip.print_letter')}</button>)}
                </div>
              ))}
              {letterText && <pre className="whitespace-pre-wrap text-xs" data-testid="pmo-letter">{letterText}</pre>}
            </div>
          )}
          {req.isError && <p role="alert" className="text-xs text-lateInk" data-testid="trip-error">{(req.error as ApiError).message}</p>}
        </div>
      )}
    </section>
  );
}
