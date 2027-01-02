import * as Dialog from '@radix-ui/react-dialog';
import { RequiredMark } from './RequiredMark';
import { AlertTriangle, Copy, ArrowRightLeft, Ban, Check, FilePlus2, GitMerge, HandMetal, Inbox, Save, Undo2, UserMinus, X, Clock, Link2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useUiFeatures } from '@/api/uiFeatures';
import { DERIVED_OFF, derive, resolveTokens } from '@/lib/derivedDates';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '@/api/client';
import { useSession } from '@/api/hooks';
import { useHandoverOpenCounts, useCancelSnagRecord, useReinspect, useRaiseNcr, useCloseCapa, useCreateRecord, useNewVersion, useRecordClaim, useRecordHistory, useRecordOp, useRecordTriage, useRecordTransfer, useRegisterRecord, useRegisterRecords, useUpdateRecord, useContractorCompanies, type RecordOp, type TriageOp } from '@/api/registers';
import { useHandoverOpenCounts, useCancelSnagRecord, useCreateRecord, useNewVersion, useRecordClaim, useRecordHistory, useRecordOp, useRecordMerge, useRecordMergeUndo, useRecordMergePreview, useRecordTriage, useRecordTransfer, useRegisterRecord, useRegisterRecords, useUpdateRecord, useContractorCompanies, type RecordOp, type TriageOp } from '@/api/registers';
import { useMatrix } from '@/api/sites';
import { EditingNotice } from './EditingNotice';
import { useAddRegisterComment, useCommentReaction, useCommentResolved, useRegisterComments } from '@/api/x';
import type { Page, RegisterDefinition, RegisterRecord } from '@/api/types';
import { registerErrorMessage, serverFieldIssues } from '@/lib/registerErrors';
import { cellLevel } from '@/lib/matrixLevels';
import { copyData, clearDuplicateSource, duplicateSource, setDuplicateSource } from '@/lib/registerDuplicate';
import { columnDefaults, defaultsFor, forEntry, forType, OWNER_NOTE, patchData, sectionsFor, typeData, typeRequired, validateRecord, visibleData, type FieldIssue } from '@/lib/registerForms';
import { tripoliToday } from '@/lib/today';
import { FieldHistory } from './logs/FieldHistory';
import { DuplicateNumberNote } from './DuplicateNumberNote';
import { ChangeDiff } from './logs/ChangeDiff';
import { FieldInput, fieldLabel, issueText, showValue, SiteCodeField, SitePicker } from './RegisterFields';
import { CommentsPanel } from './Comments';
import { RegisterActivity } from './RegisterActivity';
import { DrawerFrame, DrawerTabs, panelProps, useDrawerSettled, useReportDirty } from './DrawerFrame';
import { DraftBar, useDraft } from './DraftBar';
import { FollowButton } from './FollowButton';
import { MeetingCarryPanel, RecurrenceChip } from './MeetingCarry';
import { DocumentsPanel } from './RecordTools';
import { RelatedRecords } from './RelatedRecords';
import { AcquisitionSiteLocation } from './AcquisitionSiteLocation';
import { SiteTaskField } from './SiteTaskField';
import { SiteGateField } from './SiteGateField';
import { useRegisterLinks, useRegisterSaveWarnings } from '@/api/p4c';
import { IssueRiskSelect, RiskIssues, DismantleOrderSelect, DismantleRnSelect, HlcPurchaseRequests, OrderReceipts, RecordLinkSelect, SupplierSelect } from './P4cPanels';
import { fetchLinkDerive } from '@/api/registerLinks';
import { useRecordSlots } from '@/api/documents';
import { Holders } from './HolderChip';
import { AdvanceChildren, Balance, ExtendBooking, MembersEditor, ReadinessBadge, reservedMessage, TopUp, VehiclePicker } from './AssignmentPanels';
import { LegacyConversion } from './LegacyConversion';
import { LabelPicker } from './LabelPicker';
import { useWarrantyMonthsFor } from '@/api/warrantyMonths';
import { RecordTemplateBar } from './RecordTemplateBar';
import { RejectDialog } from './RejectDialog';
import { useToast } from './Toast';
import { useRecordAutomations } from '@/api/settings';
import { fmtDateTime } from '@/lib/time';
import { LoadingSkeleton } from './States';
import { Select } from '@/components/ui/Select';

export const STATE_TONE: Record<string, string> = { entry: 'bg-lockBg text-lockInk', in_review: 'bg-waitBg text-waitInk', in_approval: 'bg-openBg text-openInk', approved: 'bg-doneBg text-doneInk', voided: 'bg-lateBg text-lateInk' };
/** 0.15.240: the intake-triage states of a record of a triage-enabled register (Issue Log, Change Control). */
export const TRIAGE_TONE: Record<string, string> = { pending: 'bg-waitBg text-waitInk', deferred: 'bg-waitBg text-waitInk', accepted: 'bg-doneBg text-doneInk', rejected: 'bg-lateBg text-lateInk', merged: 'bg-lockBg text-lockInk' };
type Data = Record<string, unknown>;
type SiteSel = { id: string; code: string; region_id?: number } | null;

/**
 * Migration 0042: the HLC record is linked to the approved HLC purchase request of the site (a Procurement record of scope HLC, filled by the server), and a
 * record entered before the move keeps its old request fields as a read-only block.
 */
function HlcPurchaseRequest({ record }: { record: RegisterRecord }) {
  const { t } = useTranslation();
  const d = record.data as Record<string, string | undefined>;
  return (
    <>
      <section className="rounded-md bg-card2 p-3 text-sm" data-testid="reg-hlc-pr" aria-label={t('registers.hlc_pr_title')}>
        <div className="mb-1 flex items-center gap-1 font-semibold"><Link2 size={14} />{t('registers.hlc_pr_title')}</div>
        {d.procurement_record_id ? (
          <>
            <Link className="font-semibold underline" data-testid="reg-hlc-pr-link" to={`/registers/procurement?record=${d.procurement_record_id}`}>{t('registers.hlc_pr_link', { pr: d.pr_no ?? '' })}</Link>
            <p className="text-mute" data-testid="reg-hlc-pr-approval">{d.hlc_approval_date ? t('registers.hlc_pr_approved', { date: d.hlc_approval_date }) : t('registers.hlc_pr_not_approved')}</p>
          </>
        ) : <p className="text-mute" data-testid="reg-hlc-pr-missing">{t('registers.hlc_pr_missing')}</p>}
      </section>
      {(d.request_no || d.request_date) && (
        <section className="rounded-md border border-line p-3 text-sm" data-testid="reg-hlc-legacy" aria-label={t('registers.hlc_legacy_title')}>
          <div className="font-semibold">{t('registers.hlc_legacy_title')}</div>
          <p className="text-mute">{t('registers.hlc_legacy_body', { no: d.request_no ?? '—', date: d.request_date ?? '—' })}</p>
        </section>
      )}
    </>
  );
}

/** Ordering issues that do not block (Q96): shown to everyone, meant for the reviewer. */
function Warnings({ record, labelOf }: { record: RegisterRecord; labelOf: (code: string) => string }) {
  const { t } = useTranslation();
  const list = record.warnings ?? [];
  if (!list.length) return null;
  return (
    <section className="rounded-md bg-waitBg p-3 text-sm text-waitInk" data-testid="reg-warnings" aria-label={t('registers.warnings_title')}>
      <div className="mb-1 flex items-center gap-1 font-semibold"><AlertTriangle size={14} />{t('registers.warnings_title')}</div>
      <ul className="list-disc ps-5">
        {list.map((w, i) => {
          const field = w.path.replace(/^\/data\//, '');
          // 0.12.11: `related_path` names the field a GECOL date is compared with (Q151)
          const other = w.related_path ? labelOf(w.related_path.replace(/^\/data\//, '')) : '';
          return <li key={`${w.code}-${i}`} data-testid={`reg-warning-${w.code}`}>{t(`regWarnings.${w.code}`, { field: labelOf(field), other, count: (w as { count?: number }).count, defaultValue: w.message ?? w.code })}</li>;
        })}
      </ul>
    </section>
  );
}

/** 0.15.240: defer (note optional), reject (note) and merge (the surviving record + a note) all ask first; accept is one tap. */
function TriageDialog({ open, op, registerKey, selfId, onClose, onSend }: { open: boolean; op: TriageOp | null; registerKey: string; selfId: string; onClose: () => void; onSend: (note: string, duplicateOf?: string) => void }) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [dup, setDup] = useState('');
  const [err, setErr] = useState('');
  const merging = op === 'merge';
  const list = useRegisterRecords(registerKey, { q: '', region_id: '', state: '', record_type: '' }, open && merging);
  const candidates = (list.data?.pages.flatMap((p) => p.items) ?? []).filter((r) => r.id !== selfId && r.state !== 'voided' && r.triage?.state !== 'merged' && r.triage?.state !== 'rejected');
  const send = () => {
    if (merging && !dup) { setErr('required'); return; }
    if ((op === 'reject' || merging) && !note.trim()) { setErr('note'); return; }
    onSend(note.trim(), merging ? dup : undefined);
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-scrim/60" />
        <Dialog.Content data-testid="triage-dialog" className="card fixed inset-x-0 top-1/4 z-[70] mx-auto w-[min(460px,92vw)] space-y-3 p-5">
          <Dialog.Title className="font-bold">{op ? t(`registers.triage_${op}_title`) : ''}</Dialog.Title>
          <Dialog.Description className="sr-only">{t('registers.triage_title')}</Dialog.Description>
          {merging && (
            <div>
              <label htmlFor="triage-dup" className="text-sm font-semibold">{t('registers.triage_merge_pick')} *</label>
              <Select id="triage-dup" data-testid="triage-dup" className="input" value={dup} onChange={(e) => { setDup(e.target.value); setErr(''); }}>
                <option value="">{t('registers.choose')}</option>
                {candidates.map((r) => <option key={r.id} value={r.id}>{[r.site_code, r.record_type?.toUpperCase(), `v${r.version_no ?? 1}`].filter(Boolean).join(' · ')}</option>)}
              </Select>
            </div>
          )}
          <div>
            <label htmlFor="triage-note" className="text-sm font-semibold">{op === 'defer' ? t('registers.triage_note_optional') : t('approvals.note')}</label>
            <textarea id="triage-note" data-testid="triage-note" className="input min-h-24" value={note} onChange={(e) => { setNote(e.target.value); setErr(''); }} />
          </div>
          {err && <p role="alert" data-testid="triage-error" className="text-lateInk">{err === 'note' ? t('approvals.note_required') : t('regErrors.required', { field: t('registers.triage_merge_pick') })}</p>}
          <div className="flex justify-end gap-2">
            <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
            <button className={`btn ${op === 'reject' ? 'btn-danger' : 'btn-primary'}`} data-testid="triage-send" onClick={send}>{t('registers.triage_send')}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** 0.15.9557 (E6): merge a duplicate record into this one, with the links moved. The preview shows what moves and what refuses; a reason and step-up are asked on the server. */
function MergeDialog({ open, registerKey, selfId, onClose, onSend }: { open: boolean; registerKey: string; selfId: string; onClose: () => void; onSend: (duplicate: string, reason: string) => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [dup, setDup] = useState('');
  const [err, setErr] = useState('');
  const list = useRegisterRecords(registerKey, { q: '', region_id: '', state: '', record_type: '' }, open);
  const candidates = (list.data?.pages.flatMap((p) => p.items) ?? []).filter((r) => r.id !== selfId && r.state !== 'voided' && !r.merge?.merged_into);
  const preview = useRecordMergePreview(registerKey, selfId, dup || undefined);
  const conflicts = preview.data?.conflicts ?? [];
  const send = () => {
    if (!dup) { setErr('required'); return; }
    if (reason.trim().length < 3) { setErr('reason'); return; }
    onSend(dup, reason.trim());
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-scrim/60" />
        <Dialog.Content data-testid="merge-dialog" className="card fixed inset-x-0 top-1/4 z-[70] mx-auto w-[min(460px,92vw)] space-y-3 p-5">
          <Dialog.Title className="font-bold">{t('registers.merge_title')}</Dialog.Title>
          <Dialog.Description className="sr-only">{t('registers.merge_title')}</Dialog.Description>
          <div>
            <label htmlFor="merge-dup" className="text-sm font-semibold">{t('registers.merge_pick')} *</label>
            <select id="merge-dup" data-testid="merge-dup" className="input" value={dup} onChange={(e) => { setDup(e.target.value); setErr(''); }}>
              <option value="">{t('registers.choose')}</option>
              {candidates.map((r) => <option key={r.id} value={r.id}>{[r.site_code, r.record_type?.toUpperCase(), `v${r.version_no ?? 1}`].filter(Boolean).join(' · ')}</option>)}
            </select>
          </div>
          {dup && preview.data && conflicts.length === 0 && (
            <p className="text-sm text-mute" data-testid="merge-preview">{t('registers.merge_preview', { links: preview.data.links.reduce((n, l) => n + l.rows, 0), comments: preview.data.comments, triage: preview.data.triage_refs })}</p>
          )}
          {dup && conflicts.length > 0 && <p role="alert" className="text-sm text-lateInk" data-testid="merge-conflicts">{t(`registers.merge_conflict_${conflicts[0]}`, { defaultValue: conflicts[0] })}</p>}
          <div>
            <label htmlFor="merge-reason" className="text-sm font-semibold">{t('registers.merge_reason')} *</label>
            <textarea id="merge-reason" data-testid="merge-reason" className="input min-h-24" value={reason} onChange={(e) => { setReason(e.target.value); setErr(''); }} />
          </div>
          {err && <p role="alert" data-testid="merge-error" className="text-lateInk">{err === 'reason' ? t('registers.merge_reason') : t('regErrors.required', { field: t('registers.merge_pick') })}</p>}
          <div className="flex justify-end gap-2">
            <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
            <button className="btn btn-primary" data-testid="merge-send" disabled={Boolean(dup && conflicts.length > 0)} onClick={send}>{t('registers.merge_send')}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The record form, tabs and actions of a register record: the body of the drawer, and (decision V5) the body of the full record page. */

/** 99982: the Automations tab of a record -- enabled rules watching its register and what fired for it. */
function RecordAutomationsPanel({ recordId }: { recordId: string }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const q = useRecordAutomations(recordId, true);
  if (q.isLoading) return <p className="text-mute" data-testid="reg-automations-loading">{t('common.loading')}</p>;
  if (q.isError || !q.data) return <p className="text-mute" data-testid="reg-automations-error">{t('automationFlows.record_error')}</p>;
  const name = (r: { name_en: string; name_ar: string }) => (ar && r.name_ar ? r.name_ar : r.name_en);
  return (
    <div className="space-y-4" data-testid="reg-automations">
      <section>
        <h3 className="mb-1 font-semibold">{t('automationFlows.watching')}</h3>
        {q.data.watching.length === 0 ? <p className="text-mute" data-testid="reg-automations-watching-empty">{t('automationFlows.watching_empty')}</p> : (
          <ul className="space-y-1 text-sm">
            {q.data.watching.map((r) => (
              <li key={r.code} data-testid={`reg-automation-watching-${r.code}`}>
                {name(r)}{r.is_starter ? ` · ${t('automationFlows.starter')}` : ''}{r.armed_at ? ` · ${t('automationFlows.armed_at', { at: fmtDateTime(r.armed_at, i18n.language) })}` : ''}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h3 className="mb-1 font-semibold">{t('automationFlows.fired')}</h3>
        {q.data.fired.length === 0 ? <p className="text-mute" data-testid="reg-automations-fired-empty">{t('automationFlows.fired_empty')}</p> : (
          <ul className="space-y-1 text-sm">
            {q.data.fired.map((f, i) => (
              <li key={`${f.code}-${f.period_key}-${i}`} data-testid={`reg-automation-fired-${f.code}`}>
                {name(f)} · {fmtDateTime(f.fired_at, i18n.language)} · {f.period_key}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function RegisterRecordBody({ def: rawDef, record, onCreated, copyOf = null }: { def: RegisterDefinition; record: RegisterRecord | null; onCreated: (id: string) => void; /** a new record opened as a copy of this one */ copyOf?: RegisterRecord | null }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const key = rawDef.register_key;
  const lang = i18n.language;
  const rk = key;
  const declaredLinks = useRegisterLinks(key).data;
  const session = useSession().data;
  const matrix = useMatrix().data;
  const create = useCreateRecord(key), update = useUpdateRecord(key), op = useRecordOp(key), cancelSnag = useCancelSnagRecord(), reinspect = useReinspect(), raiseNcr = useRaiseNcr(), closeCapa = useCloseCapa(), claim = useRecordClaim(key), newVersion = useNewVersion(key), transfer = useRecordTransfer(key), triageOp = useRecordTriage(key);
  const create = useCreateRecord(key), update = useUpdateRecord(key), op = useRecordOp(key), cancelSnag = useCancelSnagRecord(), claim = useRecordClaim(key), newVersion = useNewVersion(key), transfer = useRecordTransfer(key), triageOp = useRecordTriage(key);
  const mergeOp = useRecordMerge(key), mergeUndo = useRecordMergeUndo(key);
  const hist = useRecordHistory(key, record?.id ?? null);
  const comments = useRegisterComments(key, record?.id ?? '', !!record?.region_id);
  const addComment = useAddRegisterComment(key, record?.id ?? '');
  const reactComment = useCommentReaction(['register-comments', key, record?.id ?? '']);
  const resolveComment = useCommentResolved(['register-comments', key, record?.id ?? '']);
  // 0.12.5: a register with a file field reads the record's slots too (the slots of a record without a site come with Q228)
  const hasFile = rawDef.fields.some((f) => f.type === 'file');
  const recSlots = useRecordSlots(key, record && (record.site_id || hasFile) ? record.id : null);
  const ctx = { refs: record?.refs, files: (recSlots.data?.items ?? []).flatMap((sl) => sl.files.filter((f) => !f.superseded_by).map((f) => ({ id: f.id, name: f.original_name }))) };
  const docsMissing = record?.state === 'entry' ? (recSlots.data?.missing_for_submit ?? []) : [];
  // A10: a shortage row of the dashboard opens a new Procurement record with the site, the request type and a remark that names the item; nothing is saved until the person submits
  const [shortageSp] = useSearchParams();
  const fromShortage = !record && rawDef.register_key === 'procurement' && ['shortage', 'reorder'].includes(shortageSp.get('from') ?? '');
  // L6: "+ New" in the Related records panel of another record opens this form with the link field already naming that record (and its site); nothing is saved until the person saves or submits
  const fromTrip = !record && rawDef.register_key === 'permits_hse' && shortageSp.get('from') === 'trip'; // 1078: plan-row Site Requests prefill
  const linkField = !record && !copyOf ? shortageSp.get('link_field') : null;
  const linkTo = linkField && /^[0-9a-f-]{8,40}$/i.test(shortageSp.get('link_to') ?? '') && rawDef.fields.some((f) => f.code === linkField && !f.read_only) && declaredLinks?.some((l) => l.field === linkField) ? shortageSp.get('link_to') : null;
  const linkSite = linkTo ? shortageSp.get('link_site') : null;
  const [data, setData] = useState<Data>(() => {
    const base = record?.data ?? (copyOf ? copyData(rawDef, copyOf) : defaultsFor(rawDef.register_key, rawDef));
    const remark = shortageSp.get('remark');
    const kind = shortageSp.get('kind');
    const withLink = linkTo && linkField ? { ...base, [linkField]: linkTo } : base;
    const withTrip = fromTrip && kind ? { ...withLink, request_kind: kind } : withLink;
    return fromShortage && remark ? { ...withTrip, remark: remark.slice(0, 500) } : withTrip;
  });
  // 0.15.88: the Contractor company of a Procurement / GECOL / HLC record (record column external_party_id; Procurement picks it, GECOL and HLC show it read-only)
  const hasContractor = ['procurement', 'gecol', 'hlc', 'issues', 'quality'].includes(rawDef.register_key);
  const [party, setParty] = useState<string>((record ?? copyOf)?.external_party?.id ?? '');
  const companies = useContractorCompanies(rawDef.register_key === 'procurement');
  const [site, setSite] = useState<SiteSel>(linkSite ? { id: linkSite, code: shortageSp.get('link_site_code') ?? '' } : (fromShortage || (!record && !copyOf)) && shortageSp.get('site') ? { id: shortageSp.get('site') as string, code: shortageSp.get('site_code') ?? '' } : (record ?? copyOf)?.site_id ? { id: (record ?? copyOf)!.site_id as string, code: (record ?? copyOf)!.site_code ?? '', region_id: (record ?? copyOf)!.region_id as number | undefined } : null);
  const [rtype, setRtype] = useState<string>((record ?? copyOf)?.record_type ?? (fromShortage ? 'pr' : ''));
  // 0.15.103: the columns prefilled from the admin's defaults on a new record; a column leaves the set when the person edits it
  const [prefilled, setPrefilled] = useState<Set<string>>(() => (record || copyOf ? new Set() : new Set(Object.keys(columnDefaults(rawDef)))));
  // B3 (0.15.731): a NEW record with a chosen site prefills the flagged columns (register_fields.prefill_from_last, seeded on the team columns) and, on the
  // registers whose form picks the contractor, the contractor itself, from the site's latest record; the values are marked prefilled, stay editable and are
  // never saved by themselves (the server never fills them: an API call or a template import stays as sent)
  const qc = useQueryClient();
  const dataRef = useRef(data);
  const partyRef = useRef(party);
  useEffect(() => { dataRef.current = data; partyRef.current = party; });
  useEffect(() => {
    const id = record || copyOf ? null : (site?.id ?? null);
    if (!id) return;
    let live = true;
    void qc.fetchQuery({
      queryKey: ['register-last-site-record', key, id], staleTime: 60_000,
      queryFn: () => api.get<Page<RegisterRecord>>(`/registers/${key}/records`, { query: { site_id: id, limit: 1 } }).then((r) => r.items[0] ?? null),
    }).then((lr) => {
      if (!live || !lr?.data) return;
      const fill: Record<string, unknown> = {};
      for (const f of rawDef.fields) {
        if (!(f as { prefill_from_last?: boolean }).prefill_from_last) continue;
        const cur = dataRef.current[f.code]; const nv = (lr.data as Record<string, unknown>)[f.code];
        if ((cur === undefined || cur === null || cur === '') && nv !== undefined && nv !== null && nv !== '') fill[f.code] = nv;
      }
      if (Object.keys(fill).length) {
        setData((prev) => ({ ...prev, ...fill }));
        setPrefilled((p) => new Set([...p, ...Object.keys(fill)]));
      }
      if (hasContractor && !partyRef.current && lr.external_party?.id) setParty(lr.external_party.id);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- drawer load keyed by site id and key; loaders must not retrigger it
  }, [site?.id, key]);
  // a copy starts dirty: it is unsaved input, so leaving it asks first and the draft keeps it
  const [dirty, setDirty] = useState((!!copyOf || !!linkTo) && !record);
  const [tried, setTried] = useState(false);
  const [server, setServer] = useState<Record<string, FieldIssue>>({});
  const [rejecting, setRejecting] = useState(false);
  const [triaging, setTriaging] = useState<TriageOp | null>(null);
  const [voiding, setVoiding] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [tab, setTab] = useState('data');
  useReportDirty(dirty);
  const settle = useDrawerSettled();

  const act = (a: string) => !!record?.allowed_actions?.includes(a as never);
  const editable = !record || act('edit');
  // Q115: unsaved input is a server-side draft of this user only (never a save, a submission or an input of a calculation)
  const dr = useDraft(`record.${rawDef.register_key}.${record?.id ?? (copyOf ? `copy.${copyOf.id}` : 'new')}`, { data, record_type: rtype }, dirty, editable);
  // 0042: the form offers only the scopes the caller may enter (the HLC Fiber Team: scope HLC); a read-only view shows the record as it is
  // 0.12.2 (Q222, D220b): the permit form offers only the permit types the caller may enter, and the streams they may choose for a purpose-based type
  // audit 2026-11-17 (C X2 / X3): a register with record types asks for the type on every new record (site-scoped or not, so a company, team,
  // contract, vehicle or booking is never created untyped), and the form shows only the fields of the chosen type
  const types = rawDef.record_types ?? [];
  const typeMissing = !record && types.length > 0 && !rtype && typeRequired(key);
  // an older record saved without a type keeps every field visible (nothing to choose from any more)
  const untypedRecord = !!record && !rtype;
  const base = editable ? forEntry(rawDef, data) : rawDef;
  const def = untypedRecord ? base : forType(base, rtype);
  const issues: Record<string, FieldIssue> = { ...validateRecord(def, data, site?.id ?? null, tripoliToday()), ...(typeMissing ? { record_type: { code: 'required' } } : {}), ...server };
  const issueList = Object.keys(issues);
  const typeLabel = (x: string) => t(`regTypes.${key}.${x}`, { defaultValue: x.toUpperCase() });
  const labelOf = (code: string) => { if (code === 'record_type') return t('registers.record_type'); const f = def.fields.find((x) => x.code === code); return f ? fieldLabel(f, lang) : code; };
  /** The values sent: those of the chosen record type only. */
  const typed = (d: Data) => (untypedRecord ? d : typeData(rawDef, rtype, d));
  // item 14: derived dates (off by default). A value is filled only into an empty field or one that still holds the value derived earlier, so a typed date always wins.
  const dd = { ...DERIVED_OFF, ...useUiFeatures().derived_dates };
  const derivedRef = useRef<Record<string, string>>({});
  const [derivedNow, setDerivedNow] = useState<string[]>([]);
  useEffect(() => {
    if (!editable) return;
    const fill: Record<string, string> = {};
    for (const d of derive(key, data, dd)) {
      const cur = data[d.target];
      if ((cur === undefined || cur === null || cur === '' || cur === derivedRef.current[d.target]) && cur !== d.value) { fill[d.target] = d.value; derivedRef.current[d.target] = d.value; }
    }
    const active = derive(key, { ...data, ...fill }, dd).filter((d) => ({ ...data, ...fill })[d.target] === derivedRef.current[d.target]).map((d) => d.target);
    setDerivedNow((p) => (p.join() === active.join() ? p : active));
    if (Object.keys(fill).length) setData((x) => ({ ...x, ...fill }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- derived drawer state keyed by data/editable/key and the warranty fields
  }, [data, editable, key, dd.warranty_end, dd.equipment_next_due, dd.equipment_interval_months]);
  /** L7: conflicts the draft would meet later (team and scope, contract, expired permit), shown while it is typed. A warning, never a block. */
  const warnable = key === 'procurement' || key === 'dismantle';
  const saveWarn = useRegisterSaveWarnings(key, site?.id, typed(data) as Record<string, unknown>, warnable && editable && (!record || record.state === 'entry'));
  const sections = sectionsFor(def, data);
  const set = (code: string, v: unknown) => { setPrefilled((p) => { if (!p.has(code)) return p; const n = new Set(p); n.delete(code); return n; }); setData((d) => ({ ...d, [code]: v })); setDirty(true); setServer((s) => { const n = { ...s }; delete n[code]; return n; }); };
  // L1: when a record is picked for a declared link, copy the fields the Settings rules name into the fields that are still empty (the person can change them)
  const fillDerived = async (field: string, entityId: string) => {
    try {
      const fills = await fetchLinkDerive(key, field, entityId);
      if (fills.length === 0) return;
      setData((d) => { const n = { ...d }; for (const x of fills) if (n[x.to_field] === undefined || n[x.to_field] === null || n[x.to_field] === '') n[x.to_field] = x.value; return n; });
      setDirty(true);
    } catch { /* a missing right or a network error only means nothing is filled */ }
  };
  // GR-4 (0.15.1366): a new Warranty / DLP record starts with the months of Settings (contractor and scope of the site); only while the person has not typed their own
  const wdmContractor = typeof data.contractor_record_id === 'string' && data.contractor_record_id ? data.contractor_record_id : null;
  const wdm = useWarrantyMonthsFor(site?.id, wdmContractor, key === 'warranty_dlp' && !record && editable);
  const wdmMonths = wdm.data?.months ?? null;
  const [wdmSeen, setWdmSeen] = useState<number | null>(null);
  if (wdmMonths !== null && wdmMonths !== wdmSeen) {
    // adjusted while rendering (no effect): applied once per looked-up value, and never over a value the person typed
    setWdmSeen(wdmMonths);
    const empty = data.months === undefined || data.months === null || data.months === '';
    if ((empty || prefilled.has('months')) && data.months !== wdmMonths) {
      setPrefilled((p) => new Set(p).add('months'));
      setData((d) => ({ ...d, months: wdmMonths }));
    }
  }
  const nav = useNavigate();
  /** A copy is traced on the new record: one comment names the source (shown in the Comments tab and the Activity list). The create itself already wrote the step and the field history. */
  const afterCopy = (r: RegisterRecord) => {
    if (!copyOf) return;
    clearDuplicateSource();
    if (r.region_id) void api.post(`/registers/${key}/records/${r.id}/comments`, { body: t('registers.dup_note', { code: copyOf.site_code ?? copyOf.id.slice(0, 8) }) }).catch(() => undefined);
  };
  const duplicate = () => { if (!record) return; setDuplicateSource(key, record); nav(`/registers/${key}?record=new`); };
  const fail = (e: unknown) => { setServer(serverFieldIssues(e)); const m = reservedMessage(t, e) ?? registerErrorMessage(t, e); if (m) toast(m, 'err'); };
  const name = (i18n.language === 'ar' && def.name_ar) || def.name_en;

  // B5 / B6 preview from the Matrix row: who holds the next levels as well.
  const row = matrix?.stages.find((s) => s.code === key);
  const me = session?.user?.employee_id;
  const n = record?.levels_required ?? row?.approval_levels ?? def.approval_levels;
  // position p of the path -> matrix cell: 1 entry, the last position is always cell 3 (approve), a 2-level path skips cell 2 (owner answer E1)
  const holds = (p: number) => !!row?.cells.find((c) => c.level === cellLevel(p, n) && !c.task_code && !c.region_id)?.assignees.some((a) => a.kind === 'user' && a.employee_id === me);
  const from = record && record.state !== 'entry' ? record.current_level ?? 2 : 1;
  let next = from + 1;
  while (me && next <= n && holds(next)) next += 1;
  const finalSelf = !!me && holds(from) && next > n && n > 1 || (n === 1 && holds(1));
  const skipTo = me && holds(from) && next > from + 1 && next <= n ? next : null;

  const save = () => {
    setTried(true);
    if (!site && def.site_scoped && def.site_link !== 'optional') { setServer({ site_id: { code: 'site_required' } }); return; }
    if (typeMissing) { setServer({ record_type: { code: 'required' } }); return; }
    const body = visibleData(def, typed(data));
    if (!record) create.mutate({ site_id: site?.id, site_code: site?.code, region_id: site?.region_id, ...(rtype ? { record_type: rtype } : {}), ...(party ? { external_party_id: party } : {}), data: body }, {
      onSuccess: (r) => { dr.clear(); afterCopy(r); toast(t('registers.saved')); setDirty(false); settle(); onCreated(r.id); }, onError: fail,
    });
    else update.mutate({ record, patch: { data: patchData(def, record.data, typed(data)), ...(party !== (record.external_party?.id ?? '') ? { external_party_id: party || null } : {}) } }, { onSuccess: () => { dr.clear(); toast(t('registers.saved')); setDirty(false); }, onError: fail });
  };
  const run = (o: RecordOp, r: RegisterRecord, note?: string) => op.mutate({ record: r, op: o, note }, {
    onSuccess: () => { toast(t(o === 'void' ? 'registers.voided' : 'approvals.done')); setRejecting(false); setVoiding(false); },
    onError: (e) => { setRejecting(false); setVoiding(false); fail(e); },
  });
  /** A8: the readiness handover asks for a confirmation when snags, issues or quality records are still open on the site (a warning, never a block). */
  const handover = useHandoverOpenCounts(site?.id, key === 'readiness_handover' && (!record || record.state === 'entry'));
  const [confirmOpen, setConfirmOpen] = useState(false);
  const submit = () => {
    setTried(true);
    if (issueList.length) return;
    if (key === 'readiness_handover' && handover.total > 0 && !confirmOpen) { setConfirmOpen(true); return; }
    setConfirmOpen(false);
    if (!record) {
      create.mutate({ site_id: site?.id, site_code: site?.code, region_id: site?.region_id, ...(rtype ? { record_type: rtype } : {}), ...(party ? { external_party_id: party } : {}), data: visibleData(def, typed(data)) }, {
        // the drawer switches to the saved record only after the submit answered, so the buttons below keep their callbacks
        onSuccess: (r) => { afterCopy(r); op.mutate({ record: r, op: 'submit' }, { onSuccess: () => { toast(t('approvals.done')); settle(); onCreated(r.id); }, onError: (e) => { fail(e); settle(); onCreated(r.id); } }); },
        onError: fail,
      });
    } else if (dirty) update.mutate({ record, patch: { data: patchData(def, record.data, typed(data)), ...(party !== (record.external_party?.id ?? '') ? { external_party_id: party || null } : {}) } }, { onSuccess: (r) => { setDirty(false); run('submit', r); }, onError: fail });
    else run('submit', record);
  };
  const busy = create.isPending || update.isPending || op.isPending || cancelSnag.isPending || reinspect.isPending || raiseNcr.isPending || closeCapa.isPending || claim.isPending || newVersion.isPending || transfer.isPending || triageOp.isPending;
  const busy = create.isPending || update.isPending || op.isPending || cancelSnag.isPending || claim.isPending || newVersion.isPending || transfer.isPending || triageOp.isPending || mergeOp.isPending || mergeUndo.isPending;
  const triageState = record?.triage?.state;
  const triageWaiting = triageState === 'pending' || triageState === 'deferred';
  const triageRun = (o: TriageOp, note?: string, duplicateOf?: string) => {
    if (!record) return;
    triageOp.mutate({ record, op: o, note, duplicate_of: duplicateOf }, {
      onSuccess: () => { toast(t('registers.triage_done')); setTriaging(null); },
      onError: (e) => { setTriaging(null); fail(e); },
    });
  };
  const [merging, setMerging] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const mergeRun = (duplicate: string, reason: string) => {
    if (!record) return;
    mergeOp.mutate({ record, duplicate, reason }, {
      onSuccess: () => { toast(t('registers.merge_done')); setMerging(false); },
      onError: (e) => { setMerging(false); fail(e); },
    });
  };
  const mergeUndoRun = (reason: string) => {
    if (!record?.merge?.merge_id) return;
    mergeUndo.mutate({ record, mergeId: record.merge.merge_id, reason }, {
      onSuccess: () => { toast(t('registers.merge_undo_done')); setUndoing(false); },
      onError: (e) => { setUndoing(false); fail(e); },
    });
  };
  const claimedBy = record?.ball_in_court?.claimed_by;
  const mine = claimedBy?.id === session?.user?.id;
  const canClaim = !!record && (act('review') || act('approve')) && !claimedBy && (record.ball_in_court?.holders.length ?? 0) > 1;
  const src = record?.task ?? null; // Q43: the task this record is the source of (set by the server at the first submission)

  return (
    <div className="flex h-full flex-col" data-testid="register-drawer-body" data-state={record?.state ?? 'new'}>
      <header className="flex items-start gap-2 border-b border-line p-4">
        <div className="flex-1">
          <Dialog.Title className="font-bold">{name} · {record ? <span className="mono">{record.site_code ?? '—'}</span> : t('registers.new')}{record?.record_type && <span className="chip ms-2 bg-card2">{typeLabel(record.record_type)}</span>}</Dialog.Title>
          <Dialog.Description className="mt-1 flex flex-wrap items-center gap-2 text-sm text-mute">
            {record ? <><span className={`chip ${STATE_TONE[record.state]}`} data-testid="reg-state">{t(`regState.${record.state}`)}</span>{t('drawer.level', { level: record.current_level ?? 1, total: n })}</> : t('registers.new_hint')}
          </Dialog.Description>
        </div>
        {record?.entity_id && <FollowButton target={{ kind: 'record', key, id: record.id }} entityId={record.entity_id} />}
        <Dialog.Close asChild><button className="btn px-2" aria-label={t('common.close')} data-testid="reg-close"><X size={16} /></button></Dialog.Close>
      </header>
      {record && <DrawerTabs value={tab} onChange={setTab} tabs={[{ id: 'data', label: t('drawer.tab_data') }, { id: 'documents', label: t('docs.tab') }, { id: 'comments', label: t('drawer.comments') }, { id: 'activity', label: t('activity.title') }, { id: 'history', label: t('drawer.history') }, { id: 'automations', label: t('automationFlows.tab_automations') }]} />}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div {...panelProps('data', tab)} className="space-y-4">
        {!record && linkTo && <p role="note" className="rounded-md border border-line bg-card2 p-2 text-sm" data-testid="reg-link-banner">{t('registers.link_banner', { label: shortageSp.get('link_label') || '' })}</p>}
        {!record && copyOf && <p role="note" className="rounded-md border border-line bg-card2 p-2 text-sm" data-testid="reg-copy-banner"><Copy size={14} className="me-1 inline" aria-hidden />{t('registers.dup_banner', { code: copyOf.site_code ?? copyOf.id.slice(0, 8) })}</p>}
        {record && <EditingNotice kind="record" id={record.id} editing={editable} testid="reg-editing-notice" />}
        {editable && <DraftBar draft={dr} onRestore={(v) => { if (v.data && typeof v.data === 'object') setData(v.data as Data); if (typeof v.record_type === 'string') setRtype(v.record_type); setDirty(true); }} />}
        {(saveWarn.data?.length ?? 0) > 0 && (
          <div role="status" data-testid="reg-save-warnings" className="rounded-md border border-warn/40 bg-warn/10 p-3 text-sm">
            <p className="font-semibold">{t('p4c.save_warn_title')}</p>
            <ul className="list-disc ps-5">{saveWarn.data?.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
            <p className="text-mute">{t('p4c.save_warn_note')}</p>
          </div>
        )}
        {OWNER_NOTE[key] && <p className="rounded-md bg-card2 p-3 text-sm" data-testid="reg-owner-note">{t(OWNER_NOTE[key])}</p>}
        {src && record?.site_id && (
          <p className="flex items-center gap-2 rounded-md bg-openBg p-3 text-sm text-openInk" data-testid="reg-source">
            <Link2 size={14} />{t('registers.source_task')}{' '}
            <Link className="font-semibold underline" data-testid="reg-source-link" to={`/sites/${record.site_id}?task=${src.id}`}>{src.task_code}</Link>
          </p>
        )}
        {record && <RecurrenceChip registerKey={key} of={record.recurrence_of} />}
        {record && key === 'meetings' && <MeetingCarryPanel recordId={record.id} state={record.state} />}
        {record && key === 'hlc' && <HlcPurchaseRequest record={record} />}
        {record && key === 'hlc' && <HlcPurchaseRequests record={record} />}
        {record && <Warnings record={record} labelOf={labelOf} />}
        {record && triageState && (
          <section className={`rounded-md p-3 text-sm ${triageWaiting ? 'bg-waitBg text-waitInk' : 'bg-card2'}`} data-testid="reg-triage" aria-label={t('registers.triage_title')}>
            <div className="mb-1 flex flex-wrap items-center gap-2 font-semibold">
              <Inbox size={14} />{t('registers.triage_title')}
              <span className={`chip ${TRIAGE_TONE[triageState]}`} data-testid="reg-triage-state">{t(`triageState.${triageState}`)}</span>
            </div>
            {triageWaiting && <p data-testid="reg-triage-hint">{t('registers.triage_hint')}</p>}
            {!triageWaiting && record.triage?.by && <p className="text-mute" data-testid="reg-triage-by">{t('registers.triage_decision_line', { action: t(`triageState.${triageState}`), name: record.triage.by.display_name, date: record.triage.at ?? '' })}</p>}
            {record.triage?.note && <p className="mt-1 whitespace-pre-line text-mute" data-testid="reg-triage-note">{record.triage.note}</p>}
            {record.triage?.duplicate_of && <Link className="mt-1 inline-block font-semibold underline" data-testid="reg-triage-dup" to={`/registers/${key}?record=${record.triage.duplicate_of}`}>{t('registers.triage_duplicate_of')}</Link>}
            {triageWaiting && act('triage') && (
              <div className="mt-2 flex flex-wrap gap-2">
                <button className="btn btn-primary" data-testid="triage-accept" disabled={busy} onClick={() => triageRun('accept')}><Check size={16} />{t('registers.triage_accept')}</button>
                <button className="btn" data-testid="triage-defer" disabled={busy} onClick={() => setTriaging('defer')}><Clock size={16} />{t('registers.triage_defer')}</button>
                <button className="btn" data-testid="triage-merge" disabled={busy} onClick={() => setTriaging('merge')}><GitMerge size={16} />{t('registers.triage_merge')}</button>
                <button className="btn btn-danger" data-testid="triage-reject" disabled={busy} onClick={() => setTriaging('reject')}><Ban size={16} />{t('registers.triage_reject')}</button>
              </div>
            )}
          </section>
        )}
        {record && act('transfer') && <p className="rounded-md bg-waitBg p-3 text-sm text-waitInk" data-testid="reg-transfer-note">{t('registers.transfer_note')}</p>}
        {record?.merge?.merged_into && <p className="rounded-md bg-waitBg p-3 text-sm text-waitInk" data-testid="reg-merged-into">{t('registers.merged_into_line')}</p>}
        {record && (act('merge') || act('merge_undo')) && (
          <div className="flex flex-wrap gap-2">
            {act('merge') && <button className="btn" data-testid="reg-merge" disabled={busy} onClick={() => setMerging(true)}><GitMerge size={16} />{t('registers.merge_action')}</button>}
            {act('merge_undo') && <button className="btn" data-testid="reg-merge-undo" disabled={busy} onClick={() => setUndoing(true)}><GitMerge size={16} />{t('registers.merge_undo')}</button>}
          </div>
        )}
        {record && key === 'meetings' && <LegacyConversion record={record} canEdit={act('edit')} />}
        {record?.last_return_note && record.state === 'entry' && <div className="rounded-md bg-lateBg p-3 text-sm text-lateInk" data-testid="reg-return-note">{t('approvals.returned_note', { note: record.last_return_note })}</div>}
        {record && record.state !== 'entry' && record.state !== 'approved' && record.state !== 'voided' && (
          <section aria-label={t('grid.ball')}>
            <div className="mb-1 text-sm text-mute">{t('grid.ball')}</div>
            <Holders holders={record.ball_in_court?.holders ?? []} />
            {claimedBy && <p className="mt-1 text-sm text-openInk" data-testid="reg-claimed-by">{t('drawer.claimed_by', { name: claimedBy.display_name })}</p>}
          </section>
        )}
        {record && (
          <ol className="flex flex-wrap gap-2 text-sm" data-testid="reg-path">
            {Array.from({ length: n }, (_, i) => i + 1).map((l) => {
              const kind = l === 1 ? 'entry' : l === n ? 'approve' : 'review';
              const st = record.state === 'approved' || l < (record.current_level ?? 1) || (l === 1 && record.state !== 'entry') ? 'done' : l === (record.current_level ?? 1) ? 'current' : 'pending';
              return <li key={l} data-status={st} className={`chip ${st === 'current' ? 'bg-openBg text-openInk' : st === 'done' ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`}>{l}. {t(`level.${kind}`)}</li>;
            })}
          </ol>
        )}

        {record && <LabelPicker kind="register_record" refId={record.id} context={rk} />}
        <RecordTemplateBar def={rawDef} record={record} onApply={(d, type) => { setData((x) => ({ ...x, ...(dd.template_tokens ? resolveTokens(d, { today: new Date().toLocaleDateString('en-CA'), me: session?.user?.id ?? null }) : d) })); if (type) setRtype(type); setPrefilled(new Set()); setDirty(true); }} />
        {derivedNow.length > 0 && <p className="text-xs text-mute" data-testid="derived-note">{t('ui.dd_suggested', { fields: derivedNow.map((c) => rawDef.fields.find((f) => f.code === c)?.label_en ?? c).join(', ') })}</p>}
        <form onSubmit={(e) => e.preventDefault()} className="space-y-5" noValidate>
          {def.site_scoped && (
            <section aria-labelledby="rs-site" className="space-y-2">
              <h3 id="rs-site" className="font-semibold">{t('regSections.site')}</h3>
              <div><label htmlFor="reg-site" className="text-sm text-mute">{t('registers.site')} *</label>
                {editable && !record ? <SitePicker value={site} onChange={(s) => { setSite(s); setDirty(true); setServer((x) => { const m = { ...x }; delete m.site_id; return m; }); }} invalid={!!issues.site_id && tried} />
                  : <div className="mono font-semibold">{site?.code ?? '—'}</div>}
                {issues.site_id && tried && <p id="reg-site-error" role="alert" data-testid="reg-error-site_id" className="text-sm text-lateInk">{t(`regErrors.${issues.site_id.code}`, { defaultValue: t('regErrors.invalid', { field: t('registers.site') }) })}</p>}
              </div>
            </section>
          )}
          {types.length > 0 && (
            <section aria-labelledby="rs-type" className="space-y-2" data-testid="reg-section-type">
              {!def.site_scoped && <h3 id="rs-type" className="font-semibold">{t('registers.record_type')}</h3>}
              <div><label htmlFor="reg-record-type" id={def.site_scoped ? 'rs-type' : undefined} className="text-sm text-mute">{t('registers.record_type')}{typeRequired(key) && <RequiredMark />}</label>
                {editable && !record
                  ? <Select id="reg-record-type" data-testid="reg-record-type" className="input" value={rtype} aria-invalid={!!issues.record_type && tried} aria-required={typeRequired(key)}
                      onChange={(e) => { setRtype(e.target.value); setDirty(true); setServer((x) => { const m = { ...x }; delete m.record_type; return m; }); }}>
                      <option value="">{t('registers.choose')}</option>{types.map((x) => <option key={x} value={x}>{typeLabel(x)}</option>)}
                    </Select>
                  : <div className="font-semibold" data-testid="reg-view-record_type">{rtype ? typeLabel(rtype) : '—'}</div>}
                {issues.record_type && tried && <p role="alert" data-testid="reg-error-record_type" className="text-sm text-lateInk">{t('registers.type_required')}</p>}
              </div>
            </section>
          )}
          {sections.map((s) => (
            <section key={s.id} aria-labelledby={`rs-${s.id}`} data-testid={`reg-section-${s.id}`} className="space-y-2">
              <h3 id={`rs-${s.id}`} className="font-semibold">{t(`regSections.${s.id}`, { defaultValue: (lang === 'ar' && s.title_ar) || s.title })}</h3>
              <div className="grid grid-cols-2 gap-3">
                {s.fields.filter((f) => !(rk === 'warehouse' && f.code === 'procurement_order_id' && (!rtype || rtype === 'adj')) && !(rk === 'gecol' && f.code === 'contractor') && !(rk === 'procurement' && f.code === 'members') && !(rk === 'financial_advances' && f.code === 'balance')).map((f) => {
                  const iss = issues[f.code];
                  const show = iss && (tried || server[f.code] || dirty);
                  return (
                    <div key={f.code} className={(f.type === 'text' && f.code === 'remark') || ['child_list', 'multi_user', 'multi_site'].includes(f.type) ? 'col-span-2' : ''}>
                      <div className="flex items-center gap-1"><label htmlFor={`reg-field-${f.code}`} className="text-sm text-mute">{fieldLabel(f, lang)}{f.required && <RequiredMark />}</label>
                        {!record && prefilled.has(f.code) && <span className="chip bg-card2 text-xs text-mute" data-testid={`reg-prefilled-${f.code}`} title={t('registers.prefilled_hint')}>{t('registers.prefilled')}</span>}
                        {f.list?.status === 'pending' && <span className="chip bg-waitBg text-xs text-waitInk" data-testid={`reg-list-pending-${f.code}`} title={t('lists.pending_hint')}>{t('lists.pending')}</span>}
                        {record && <FieldHistory entityType="register_record" entityId={record.entity_id} field={f.code} label={fieldLabel(f, lang)} onRestore={editable && ['text', 'number', 'date', 'yes_no'].includes(f.type) ? (v) => set(f.code, v) : undefined} />}</div>
                      {rk === 'car_dispatcher' && f.code === 'vehicle_id'
                        ? <VehiclePicker value={data.vehicle_id} onChange={(v) => set('vehicle_id', v)} from={data.from_date as string} to={data.to_date as string} vehicleType={data.required_type as string} bookingId={record?.id} disabled={!editable} invalid={!!show} />
                        : ((rk as string) === 'rf_design' && (f.code === 'mw_far_end_site' || f.code === 'backup_site')) || (rk === 'risks' && f.code === 'affected_site_ids')
                        ? <SiteCodeField id={`reg-field-${f.code}`} value={data[f.code]} onChange={(v) => set(f.code, v)} multi={f.code === 'affected_site_ids'} naOption={f.code === 'mw_far_end_site'} selfCode={site?.code} disabled={!editable} invalid={!!show} />
                        : key === 'issues' && f.code === 'risk_entity_id'
                        ? <IssueRiskSelect value={data[f.code]} onChange={(v) => set(f.code, v)} editable={editable} invalid={!!show} />
                        : key === 'dismantle' && f.code === 'procurement_order_id'
                        ? <DismantleOrderSelect siteId={site?.id} part={rtype} value={data[f.code]} onChange={(v) => set(f.code, v)} editable={editable} invalid={!!show} />
                        : key === 'dismantle' && f.code === 'closing_rn_id'
                        ? <DismantleRnSelect siteId={site?.id} part={rtype} value={data[f.code]} onChange={(v) => set(f.code, v)} editable={editable} invalid={!!show} />
                        : ((key === 'issues' && f.code === 'blocked_gate_or_task') || (key === 'change_control' && f.code === 'affected_task_code') || (key === 'deliverables' && f.code === 'task_code'))
                        ? <SiteTaskField id={`reg-field-${f.code}`} siteId={site?.id} value={data[f.code]} onChange={(v) => set(f.code, v)} disabled={!editable} invalid={!!show} />
                        : key === 'deliverables' && f.code === 'gate_code'
                        ? <SiteGateField id={`reg-field-${f.code}`} siteId={site?.id} value={data[f.code]} onChange={(v) => set(f.code, v)} disabled={!editable} invalid={!!show} />
                        : key === 'invoices' && f.code === 'supplier_party_id'
                        ? <SupplierSelect value={data[f.code]} onChange={(v) => set(f.code, v)} editable={editable} invalid={!!show} />
                        : key !== 'hlc' && declaredLinks?.some((l) => l.field === f.code)
                        ? <RecordLinkSelect registerKey={key} field={f.code} siteId={site?.id} value={data[f.code]} onChange={(v) => { set(f.code, v); if (v) void fillDerived(f.code, v); }} editable={editable} invalid={!!show} targetLabel={declaredLinks.find((l) => l.field === f.code)?.target_register || declaredLinks.find((l) => l.field === f.code)?.target_source || undefined} hint={linkHint(data, f.code)} />
                        : editable && !(key === 'dismantle' && f.code === 'closing_rn_ref' && data.closing_rn_id) ? <FieldInput field={f} value={data[f.code]} onChange={(v) => set(f.code, v)} invalid={!!show} ctx={ctx} />
                        : f.type === 'child_list' ? <FieldInput field={f} value={data[f.code]} onChange={() => undefined} disabled ctx={ctx} />
                        : <div className="font-semibold whitespace-pre-line" data-testid={`reg-view-${f.code}`}>{showValue(f, data[f.code], lang, t, ctx)}</div>}
                      {editable && (f as { warn_duplicates?: boolean }).warn_duplicates && <DuplicateNumberNote registerKey={key} field={f.code} value={data[f.code]} entityId={record?.entity_id} />}
                      {f.code === 'has_expiry' && data.has_expiry === false && <span className="chip mt-1 bg-doneBg text-doneInk" data-testid="reg-permanent">{t('registers.permanent')}</span>}
                      {show && <p id={`reg-field-${f.code}-error`} role="alert" data-testid={`reg-error-${f.code}`} className="text-sm text-lateInk">{issueText(t, fieldLabel(f, lang), iss, labelOf)}</p>}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
          {hasContractor && (
            <section aria-labelledby="rs-contractor" data-testid="reg-section-contractor" className="space-y-2">
              <h3 id="rs-contractor" className="font-semibold">{t('registers.contractor')}</h3>
              {editable && rk === 'procurement' ? (
                <div><label htmlFor="reg-contractor" className="text-sm text-mute">{t('registers.contractor_company')}</label>
                  <Select id="reg-contractor" data-testid="reg-contractor" className="input" value={party} onChange={(e) => { setParty(e.target.value); setDirty(true); }}>
                    <option value="">{t('registers.choose')}</option>
                    {(companies.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}{c.scopes?.length ? ` (${c.scopes.join(', ')})` : ''}</option>)}
                    {party && !(companies.data ?? []).some((c) => c.id === party) && record?.external_party && <option value={party}>{record.external_party.name}</option>}
                  </Select>
                  <p className="text-xs text-mute">{t('registers.contractor_hint')}</p>
                </div>
              ) : <div className="font-semibold" data-testid="reg-view-contractor">{(rk === 'procurement' ? record?.external_party?.name : record?.procurement_contractor?.name) ?? '—'}</div>}
            </section>
          )}
        </form>
        {rk === 'procurement' && (
          <section aria-labelledby="rs-assignment" data-testid="reg-section-assignment" className="space-y-2">
            <h3 id="rs-assignment" className="font-semibold">{t('procAssign.title')}</h3>
            {record && <ReadinessBadge recordId={record.id} />}
            <MembersEditor value={data.members} onChange={(v) => set('members', v)} disabled={!editable} names={Object.fromEntries(Object.entries(record?.refs?.users ?? {}).map(([id, u]) => [id, (u as { display_name: string }).display_name]))} />
          </section>
        )}
        {record && rk === 'procurement' && record.state === 'approved' && <OrderReceipts entityId={record.entity_id as string} />}
        {record && key === 'risks' && <RiskIssues entityId={record.entity_id as string} materialized={record.state === 'approved' && record.data.status === 'Materialized'} />}
        {record && (def.register_key as string) === 'acquisition' && record.site_id && <AcquisitionSiteLocation siteId={record.site_id} data={record.data} />}
        {record && <RelatedRecords registerKey={rk} entityId={record.entity_id as string} siteId={record.site_id} siteCode={record.site_code} />}
        {record && rk === 'financial_advances' && <Balance record={record} />}
        {record && rk === 'financial_advances' && record.record_type === 'advance' && record.state === 'approved' && <TopUp record={record} onDone={onCreated} />}
        {record && rk === 'financial_advances' && record.record_type === 'advance' && record.state === 'approved' && ['disbursed', 'settlement_in_progress'].includes(String((record.data as { advance_state?: string }).advance_state)) && <AdvanceChildren record={record} onDone={onCreated} />}
        {record && rk === 'car_dispatcher' && record.record_type === 'booking' && record.state === 'approved' && <ExtendBooking record={record} onDone={onCreated} />}
        </div>

        {record && (
          <div {...panelProps('documents', tab)}>
            {tab === 'documents' && <DocumentsPanel target={{ kind: 'record', record }} />}
          </div>
        )}
        {record && (
          <div {...panelProps('comments', tab)}>
            {/* a global record (no region) has no thread yet: the server answers 422, so the box is not offered */}
            {record.region_id ? (
              <CommentsPanel items={comments.data?.items} loaded={comments.isSuccess} pending={addComment.isPending} error={addComment.isError ? registerErrorMessage(t, addComment.error) : null}
                cells={def.fields.filter((f) => f.type !== 'file').map((f) => ({ key: f.code, label: labelOf(f.code) }))}
                onSend={(body, ids, o) => addComment.mutate({ body, ...(ids.length ? { mention_user_ids: ids } : {}), ...o })}
                onReact={(commentId, emoji, on) => reactComment.mutate({ commentId, emoji, on })}
                onToggleResolved={(commentId, resolved) => resolveComment.mutate({ commentId, resolved })} />
            ) : <p className="text-mute" data-testid="reg-comments-global">{t('registers.comments_global')}</p>}
          </div>
        )}
        {record && (
          <div {...panelProps('activity', tab)}>
            <RegisterActivity registerKey={key} recordId={record.id} entityId={record.entity_id} hasThread={!!record.region_id} />
          </div>
        )}
        {record && (
          <section {...panelProps('history', tab)}>
            <h3 id="rg-history" className="mb-1 flex items-center gap-1 font-semibold"><Clock size={14} />{t('drawer.history')}</h3>
            <ol data-testid="reg-history" className="space-y-1 text-sm">
              {hist.data?.items.map((x) => <li key={x.id} data-previous-path={x.previous_path ? 'true' : undefined}>{t(`step.${x.action}`, { defaultValue: x.action })} · L{x.level} · {x.acted_by?.display_name}{x.self_approval ? ` · ${t('drawer.self_approval')}` : ''}{x.note ? ` — ${x.note}` : ''}{x.previous_path && <span className="chip ms-2 bg-lockBg text-lockInk" data-testid="history-previous-path">{t('drawer.previous_path')}</span>}</li>)}
              {hist.isSuccess && !hist.data.items.length && <li className="text-mute">{t('drawer.no_history')}</li>}
              {hist.isError && <li className="text-mute">{t('registers.history_soon')}</li>}
            </ol>
            <ChangeDiff entityType="register_record" entityId={record.entity_id} />
          </section>
        )}
        {record && (
          <div {...panelProps('automations', tab)}>
            {tab === 'automations' && <RecordAutomationsPanel recordId={record.id} />}
          </div>
        )}
      </div>
      <footer className="space-y-2 border-t border-line p-4">
        {editable && (!record || act('submit')) && (finalSelf || skipTo) && <p className="text-sm text-waitInk" data-testid="reg-skip-note">{finalSelf ? t('drawer.self_approval_note') : t('drawer.skip_note', { level: skipTo })}</p>}
        {docsMissing.length > 0 && (!record || act('submit')) && <p className="text-sm text-lateInk" data-testid="reg-docs-missing">{t('recDocs.missing', { list: docsMissing.join(', ') })}</p>}
        {editable && tried && issueList.length > 0 && <p className="text-sm text-lateInk" data-testid="reg-missing">{t('registers.fix_list', { list: issueList.map((c) => (c === 'site_id' ? t('registers.site') : labelOf(c))).join(', ') })}</p>}
        {confirmOpen && handover.total > 0 && (
          <div role="alertdialog" aria-label={t('handoverWarn.title')} className="space-y-2 rounded-md border border-waitInk bg-waitBg p-3 text-sm text-waitInk" data-testid="reg-handover-warn">
            <p className="font-semibold">{t('handoverWarn.title')}</p>
            <p data-testid="reg-handover-counts">{t('handoverWarn.counts', { snags: handover.snags, issues: handover.issues, quality: handover.quality })}</p>
            <p>{t('handoverWarn.ask')}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn" data-testid="reg-handover-cancel" onClick={() => setConfirmOpen(false)}>{t('handoverWarn.cancel')}</button>
              <button type="button" className="btn btn-primary" data-testid="reg-handover-confirm" disabled={busy} onClick={submit}>{t('handoverWarn.confirm')}</button>
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {record && <button className="btn" data-testid="reg-duplicate" title={t('registers.duplicate_hint')} disabled={busy} onClick={duplicate}><Copy size={16} />{t('registers.duplicate')}</button>}
          {record && act('new_version') && <button className="btn" data-testid="reg-new-version" disabled={busy} onClick={() => newVersion.mutate(record, { onSuccess: (r) => { toast(t('registers.version_created')); onCreated(r.id); }, onError: fail })}><FilePlus2 size={16} />{t('registers.new_version')}</button>}
          {record && act('transfer') && <button className="btn" data-testid="reg-transfer" disabled={busy} onClick={() => transfer.mutate({ record }, { onSuccess: () => toast(t('registers.transferred')), onError: fail })}><ArrowRightLeft size={16} />{t('registers.transfer')}</button>}
          {record && act('void') && <button className="btn" data-testid="reg-void" disabled={busy} onClick={() => setVoiding(true)}><Ban size={16} />{t('registers.void')}</button>}
          {record && act('reinspect') && <button className="btn" data-testid="reg-reinspect" disabled={busy} onClick={() => reinspect.mutate(record, { onSuccess: (r) => { toast(t('registers.reinspect_done')); onCreated(r.id); }, onError: fail })}><FilePlus2 size={16} />{t('registers.reinspect')}</button>}
          {record && act('raise_ncr') && <button className="btn" data-testid="reg-raise-ncr" disabled={busy} onClick={() => raiseNcr.mutate(record, { onSuccess: (r) => { toast(t('registers.raise_ncr_done')); onCreated(r.id); }, onError: fail })}><FilePlus2 size={16} />{t('registers.raise_ncr')}</button>}
          {record && act('close_capa') && <button className="btn" data-testid="reg-close-capa" disabled={busy} onClick={() => closeCapa.mutate(record, { onSuccess: () => toast(t('registers.close_capa_done')), onError: fail })}><FilePlus2 size={16} />{t('registers.close_capa')}</button>}
          {record && act('cancel_snag') && <button className="btn btn-danger" data-testid="reg-cancel-snag" disabled={busy} onClick={() => setCancelling(true)}><Ban size={16} />{t('registers.cancel_snag')}</button>}
          {record && canClaim && <button className="btn" data-testid="reg-claim" disabled={busy} onClick={() => claim.mutate({ record, op: 'claim' }, { onError: fail })}><HandMetal size={16} />{t('drawer.claim')}</button>}
          {record && mine && <button className="btn" data-testid="reg-release" disabled={busy} onClick={() => claim.mutate({ record, op: 'release' }, { onError: fail })}><UserMinus size={16} />{t('drawer.release')}</button>}
          {record && act('reject') && <button className="btn btn-danger" data-testid="reg-reject" disabled={busy} onClick={() => setRejecting(true)}><Undo2 size={16} />{t('approvals.reject')}</button>}
          {editable && <button className="btn" data-testid="reg-save" disabled={busy || (!!record && !dirty)} onClick={save}><Save size={16} />{t('registers.save_draft')}</button>}
          {editable && (!record || act('submit')) && <button className="btn btn-primary ms-auto" data-testid="reg-submit" disabled={busy || (tried && issueList.length > 0) || docsMissing.length > 0} onClick={submit}><Check size={16} />{finalSelf ? t('drawer.submit_final') : t('drawer.submit')}</button>}
          {record && act('review') && <button className="btn btn-primary ms-auto" data-testid="reg-review" disabled={busy} onClick={() => run('review', record)}><Check size={16} />{t('approvals.pass')}</button>}
          {record && act('approve') && <button className="btn btn-primary ms-auto" data-testid="reg-approve" disabled={busy} onClick={() => run('approve', record)}><Check size={16} />{t('approvals.approve')}</button>}
        </div>
      </footer>
      {record && <RejectDialog open={rejecting} title={t('approvals.reject_title', { site: record.site_code ?? name })} onClose={() => setRejecting(false)} onSend={(note) => run('reject', record, note)} />}
      {record && <TriageDialog open={!!triaging} op={triaging} registerKey={key} selfId={record.id} onClose={() => setTriaging(null)} onSend={(note, dup) => triaging && triageRun(triaging, note, dup)} />}
      {record && <RejectDialog open={voiding} title={t('registers.void_title')} onClose={() => setVoiding(false)} onSend={(note) => run('void', record, note)} />}
      {record && <MergeDialog open={merging} registerKey={key} selfId={record.id} onClose={() => setMerging(false)} onSend={mergeRun} />}
      {record && <RejectDialog open={undoing} title={t('registers.merge_undo_title')} onClose={() => setUndoing(false)} onSend={mergeUndoRun} />}
      {record && <RejectDialog open={cancelling} title={t('registers.cancel_snag_title')} onClose={() => setCancelling(false)}
        onSend={(reason) => cancelSnag.mutate({ record, reason }, { onSuccess: () => { toast(t('registers.cancel_snag_done')); setCancelling(false); }, onError: (e) => { setCancelling(false); fail(e); } })} />}
    </div>
  );
}

/** `recordId`: an id opens that record, 'new' opens an empty form, null is closed. `nav` = the ids of the list shown behind, for next/previous. */
/** L2: the number typed in the record (a text field whose code ends in _no, _number or _ref) that the closest-record suggestion matches against. */
function linkHint(data: Record<string, unknown>, except: string): string {
  for (const [k, v] of Object.entries(data)) if (k !== except && /(_no|_number|_ref)$/.test(k) && typeof v === 'string' && v.trim() !== '') return v.trim().slice(0, 100);
  return '';
}

export function RegisterDrawer({ def, recordId, onClose, onOpen, nav }: { def: RegisterDefinition; recordId: string | null; onClose: () => void; onOpen: (id: string) => void; nav?: string[] }) {
  const { t } = useTranslation();
  const isNew = recordId === 'new';
  const q = useRegisterRecord(def.register_key, isNew ? null : recordId);
  const copyOf = duplicateSource(def.register_key, recordId);
  // a copy is only for the form it was started for: opening anything else drops it
  useEffect(() => { if (!isNew) clearDuplicateSource(); }, [isNew]);
  return (
    <DrawerFrame name="register" testid="register-drawer" link={recordId && !isNew ? `${window.location.pathname}?record=${recordId}` : undefined} wide={640} open={!!recordId} onClose={onClose} nav={nav && !isNew ? { ids: nav, current: recordId, onGo: onOpen } : undefined}>
      {isNew ? <RegisterRecordBody key={copyOf ? `copy-${copyOf.id}` : 'new'} def={def} record={null} copyOf={copyOf} onCreated={onOpen} />
        : q.data ? <RegisterRecordBody key={`${q.data.id}`} def={def} record={q.data} onCreated={onOpen} />
          : <div className="p-4"><Dialog.Title className={q.isError ? 'font-bold' : 'sr-only'}>{q.isError ? t('regErrors.not_found') : t('common.loading')}</Dialog.Title>{!q.isError && <LoadingSkeleton rows={2} testid="drawer-loading" />}</div>}
    </DrawerFrame>
  );
}

