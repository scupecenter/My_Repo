import { FormDialog } from './FormDialog';
import { RequiredMark } from './RequiredMark';
import { Camera, Download, Eye, FilePlus2, FileUp, History, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { downloadGenerated, generatedHtml, printHtml, useArchiveRows, useLibraryForms } from '@/api/library';
import { GenerateDialog } from '@/pages/library/Forms';
import { downloadDocument, downloadStamped, openDocument, suggestSlots, taskTarget, useAddSlot, useSlotUpload, useWithdrawFile, type DocumentSlot, type SlotSuggestion, type SlotTarget } from '@/api/documents';
import type { TaskDetail } from '@/api/types';
import { taskErrorMessage } from '@/lib/taskErrors';
import { AnnotatePhoto } from './AnnotatePhoto';
import { RecordVideo } from './RecordVideo';
import { PhotoCamera } from './PhotoCamera';
import { LabelPicker } from './LabelPicker';
import { useToast } from './Toast';
=======
import { useAdvancedOps } from '@/api/advancedOps';
import { DocumentReview } from './DocumentReview';
import { PhotoReview } from './PhotoReview';
import { useAdvancedOps } from '@/api/advancedOps';
import { DocumentReview } from './DocumentReview';

const SLOT_TONE: Record<string, string> = { approved: 'bg-doneBg text-doneInk', uploaded: 'bg-openBg text-openInk', in_review: 'bg-waitBg text-waitInk', rejected: 'bg-lateBg text-lateInk', missing: 'bg-lockBg text-lockInk', not_required: 'bg-lockBg text-lockInk' };
const IMAGE_FORMATS = new Set(['jpg', 'jpeg', 'png', 'heic', 'webp']);
const MB = 1024 * 1024;

export const slotUploadable = (s: DocumentSlot, edit: boolean): boolean =>
  s.can_upload ?? (edit && (s.status === 'missing' || s.status === 'uploaded' || s.status === 'rejected'));

/** Plain words for a refused upload: the reason the server gives for a rejected file, the limit for a large one. */
export function uploadMessage(t: (k: string, o?: Record<string, unknown>) => string, e: unknown, slot?: DocumentSlot): string {
  if (e instanceof ApiError) {
    const p = e.problem as unknown as { reason?: string; max_size_mb?: number; allowed?: string[] };
    if (e.code === 'file_too_large') return t('docs.err.too_large', { mb: p.max_size_mb ?? slot?.max_size_mb ?? 20 });
    if (e.code === 'file_rejected') {
      const key = `docs.rej.${p.reason ?? 'unknown_type'}`;
      const txt = t(key, { formats: (p.allowed ?? slot?.formats ?? []).join(', ') });
      return txt === key ? t('docs.rej.unknown_type') : txt;
    }
    if (e.code === 'invalid_transition' || e.code === 'not_eligible_holder') return t(`taskErrors.${e.code}`);
  }
  return taskErrorMessage(t as never, e) || t('drawer.upload_failed');
}

/** The checks the browser can make before sending (the server checks the bytes again): size and the extension against the document's formats. */
export function precheck(t: (k: string, o?: Record<string, unknown>) => string, slot: DocumentSlot, f: File): string | null {
  const max = (slot.max_size_mb ?? 20) * MB;
  if (f.size > max) return t('docs.err.too_large', { mb: slot.max_size_mb ?? 20 });
  if (f.size === 0) return t('docs.rej.empty');
  const ext = (f.name.split('.').pop() ?? '').toLowerCase().replace('jpeg', 'jpg');
  const ok = (slot.formats ?? []).map((x) => x.toLowerCase().replace('jpeg', 'jpg'));
  if (ok.length > 0 && ext && f.type !== '' && !ok.includes(ext) && !(f.type.startsWith('image/') && ok.includes(f.type.slice(6).replace('jpeg', 'jpg')))) return t('docs.rej.format_not_allowed', { formats: (slot.formats ?? []).join(', ') });
  return null;
}

const acceptOf = (s: DocumentSlot): string => (s.formats ?? []).map((x) => `.${x}`).join(',');
const camera = (s: DocumentSlot): boolean => s.kind === 'photo' || (s.formats ?? []).some((x) => IMAGE_FORMATS.has(x.toLowerCase()));
const size = (n: number): string => (n >= MB ? `${(n / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** A task document with an approved form: opens the Library generate dialog for this site (the same preview, number, print and signed upload). */
function GenerateButton({ slot, generate }: { slot: DocumentSlot; generate: GenerateContext }) {
  const { t } = useTranslation();
  const forms = useLibraryForms();
  const [open, setOpen] = useState(false);
  const form = (forms.data?.items ?? []).find((f) => f.kind === 'html' && f.doc_code === slot.doc_code && (generate.recordId ? true : f.trigger_task_code === generate.taskCode));
  if (!form) return null;
  return (
    <>
      <button type="button" className="btn mt-2 text-sm" data-testid={`slot-generate-${slot.id}`} onClick={() => setOpen(true)}><FilePlus2 size={14} />{t('docs.generate')}</button>
      {open && <GenerateDialog form={form} initialSite={{ id: generate.siteId, site_code: generate.siteCode, name: null }} recordId={generate.recordId} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * The generated copy of this document, shown inside the slot as its own entry: "Generated copy (unsigned)". It is not a file of the slot (the slot
 * status, the signed and stamped upload and the L2 approval are untouched); open, print and download read the Library copy (audited).
 */
function GeneratedCopy({ slot, generate }: { slot: DocumentSlot; generate: GenerateContext }) {
  const { t } = useTranslation();
  const rows = useArchiveRows({ doc_code: slot.doc_code, site_id: generate.siteId });
  const row = (rows.data?.pages[0]?.items ?? []).find((r) => r.slot_id === slot.id && !!r.generated_id);
  if (!row?.generated_id) return null;
  const id = row.generated_id;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-2 rounded-md bg-card2 p-2 text-xs" data-testid={`slot-generated-${slot.id}`}>
      <span className="chip bg-waitBg text-waitInk">{t('docs.generated_copy')}</span>
      {row.doc_number && <span className="mono">{row.doc_number}</span>}
      <button type="button" className="btn min-h-6 min-w-6 px-2 py-1 text-xs" data-testid={`slot-generated-open-${slot.id}`} onClick={() => void generatedHtml(id, 'view').then((h) => { const w = window.open('', '_blank'); if (w) { w.opener = null; w.document.title = row.doc_number ?? ''; const f = w.document.createElement('iframe'); f.setAttribute('sandbox', ''); f.style.cssText = 'border:0;width:100%;height:100vh'; f.srcdoc = h; w.document.body.style.margin = '0'; w.document.body.append(f); } }).catch(() => undefined)}><Eye size={12} className="me-1 inline" />{t('docs.open')}</button>
      <button type="button" className="btn min-h-6 min-w-6 px-2 py-1 text-xs" data-testid={`slot-generated-print-${slot.id}`} onClick={() => void generatedHtml(id, 'print').then(printHtml).catch(() => undefined)}>{t('lib.print')}</button>
      <button type="button" className="btn min-h-6 min-w-6 px-2 py-1 text-xs" data-testid={`slot-generated-dl-${slot.id}`} onClick={() => void downloadGenerated(id).catch(() => undefined)}><Download size={12} className="me-1 inline" />{t('lib.download')}</button>
    </p>
  );
}

/** Q-02: the task whose photos a reviewer decides; `canDecide` when the task lists review or approve among the caller's allowed actions. */
export interface PhotoReviewContext { taskId: string; siteId?: string; version?: number; canDecide: boolean }

export interface GenerateContext { siteId: string; siteCode: string; taskCode: string; /** a register record: the document is generated from this approved record (0711) */ recordId?: string }

function SlotCard({ slot, canUpload, review, onFile, onReplace, onWithdraw, onDeclare, onAddCandidate, busy, generate }: {
  slot: DocumentSlot; canUpload: boolean; review?: PhotoReviewContext; generate?: GenerateContext; onReplace?: (f: File, group: string) => void; onFile: (f: File, marks?: { signed: boolean; stamped: boolean }, fromCamera?: boolean) => void; onWithdraw: (fileId: string) => void; onDeclare: () => void; onAddCandidate: (label: string) => void; busy: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [over, setOver] = useState(false);
  const [history, setHistory] = useState(false);
  // GAP2-08: review stamps and version compare show only when the area is on in Settings > Advanced operations
  const adv = useAdvancedOps();
  const reviewOn = adv.data?.config.document_review.enabled === true;
  const [reviewFile, setReviewFile] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const annRef = useRef<HTMLInputElement>(null);
  const [annotate, setAnnotate] = useState<File | null>(null);
  // 0555: a document type that needs a signed and / or stamped copy: the uploader says whether this file is that copy (ticked by default)
  const needsMarks = slot.needs_signature === true || slot.needs_stamp === true;
  const [signed, setSigned] = useState(true);
  const [stamped, setStamped] = useState(true);
  const give = (f: File, fromCamera = false) => onFile(f, needsMarks ? { signed: slot.needs_signature === true && signed, stamped: slot.needs_stamp === true && stamped } : undefined, fromCamera);
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f && canUpload) give(f); };
  // Item 14 widened to every document slot (tasks and register records): the slot's format list - set in Settings on the document
  // definitions - is the gate. Annotate where a PNG can land, a short field video where the slot allows a video format (or lists no
  // formats, meaning unrestricted); never on a read-only slot. The snag surface keeps its own buttons in SiteSnags.
  const fmts = (slot.formats ?? []).map((x) => x.toLowerCase());
  const annotateOk = fmts.length === 0 || fmts.includes('png');
  const videoOk = fmts.length === 0 || fmts.some((f) => f === 'webm' || f === 'mp4' || f === 'mov');
  const name = (i18n.language === 'ar' && slot.name_ar) || slot.name_en;
  const current = slot.files.filter((f) => f.is_current);
  const older = slot.files.filter((f) => !f.is_current);
  const fileLine = (f: (typeof slot.files)[number], old: boolean) => (
    <li key={f.id} className={`flex flex-wrap items-center gap-2 ${old ? 'opacity-75' : ''}`} data-testid={`file-${f.id}`}>
      <button type="button" className="mono truncate text-link hover:underline" data-testid={`file-dl-${f.id}`} title={f.download_name} onClick={() => void downloadDocument(f.id)}><Download size={12} className="me-1 inline" />{f.original_name}</button>
      <button type="button" className="btn min-h-6 min-w-6 px-2 py-1 text-xs" data-testid={`file-open-${f.id}`} title={t('docs.open_hint')} onClick={() => void openDocument(f.id, f.mime_type).catch(() => undefined)}><Eye size={12} className="me-1 inline" />{t('docs.open')}</button>
      {canUpload && !old && onReplace && (
        <label className="btn cursor-pointer min-h-6 min-w-6 px-2 py-1 text-xs" data-testid={`file-replace-${f.id}`} title={t('docs.replace_hint')}>
          <RefreshCw size={12} className="me-1 inline" />{t('docs.replace')}
          <input type="file" className="sr-only" accept={acceptOf(slot) || undefined} data-testid={`file-replace-input-${f.id}`} disabled={busy}
            onChange={(e) => { const file = e.target.files?.[0]; if (file) onReplace(file, f.file_group_id); e.target.value = ''; }} />
        </label>
      )}
      <span className="chip bg-card2" data-testid={`file-v-${f.id}`}>v{f.version}</span>
      <span className="text-xs">{size(f.size_bytes)}</span>
      {f.signed && <span className="chip bg-doneBg text-doneInk" data-testid={`file-signed-${f.id}`}>{t('docs.signed')}</span>}
      {f.stamped && <span className="chip bg-doneBg text-doneInk" data-testid={`file-stamped-${f.id}`}>{t('docs.stamped')}</span>}
      {f.outside_radius && <span className="chip bg-waitBg text-waitInk" data-testid={`file-outside-${f.id}`}>{t('photoStamp.outside_flag')}</span>}
      {f.photo_stamped && <button type="button" className="chip bg-card2" data-testid={`file-stamped-copy-${f.id}`} onClick={() => void downloadStamped(f.id)}>{t('photoStamp.stamped_copy')}</button>}
      {f.unknown_capture_date && <span className="chip bg-waitBg text-waitInk" data-testid={`file-unknown-date-${f.id}`}>{t('docs.unknown_capture')}</span>}
      {f.capture_date && <span className="text-xs" data-testid={`file-capture-${f.id}`}>{t('docs.captured', { date: f.capture_date.slice(0, 10) })}</span>}
      {canUpload && !old && <button type="button" className="btn ms-auto min-h-6 min-w-6 px-2 py-1 text-xs" aria-label={t('docs.withdraw')} data-testid={`file-withdraw-${f.id}`} disabled={busy} onClick={() => onWithdraw(f.id)}><Trash2 size={12} /></button>}
      {reviewOn && <button type="button" className="btn min-h-6 min-w-6 px-2 py-1 text-xs" aria-expanded={reviewFile === f.id} data-testid={`file-review-${f.id}`} onClick={() => setReviewFile(reviewFile === f.id ? null : f.id)}>{t('docReview.review')}</button>}
      {reviewOn && reviewFile === f.id && <DocumentReview file={f} others={slot.files.filter((x) => x.id !== f.id)} />}
    </li>
  );
  return (
    <li data-testid={`slot-${slot.id}`} data-status={slot.status} className="rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <b>{name}</b>{slot.candidate_label && <span className="chip bg-card2" data-testid={`slot-candidate-${slot.id}`}>{slot.candidate_label}</span>}
        {slot.mandatory && slot.status !== 'not_required' && <RequiredMark />}
        {slot.conditional && <span className="chip bg-card2 text-xs" data-testid={`slot-conditional-${slot.id}`}>{t('docs.conditional')}</span>}
        <span className={`chip ms-auto ${SLOT_TONE[slot.status]}`} data-testid={`slot-status-${slot.id}`}>{t(`slotStatus.${slot.status}`)}</span>
      </div>
      <div className="my-1" data-testid={`slot-labels-${slot.id}`}><LabelPicker kind="document" refId={slot.id} /></div>
      <p className="text-xs text-mute" data-testid={`slot-limits-${slot.id}`}>{t('docs.limits', { formats: (slot.formats ?? []).join(', '), mb: slot.max_size_mb ?? 20 })}{slot.max_files ? ` · ${t('docs.max_files', { n: slot.max_files })}` : ''}</p>
      {(slot.photos_missing ?? 0) > 0 && <p className="mt-1 rounded-md bg-waitBg p-2 text-xs text-waitInk" data-testid={`slot-photos-missing-${slot.id}`}>{t('docs.photos_missing', { n: slot.photos_missing, min: slot.photo_min_count })}</p>}
      {slot.awaiting_signed_copy && <p className="mt-1 rounded-md bg-waitBg p-2 text-xs text-waitInk" data-testid={`slot-awaiting-signed-${slot.id}`}>{t('docs.awaiting_signed')}</p>}
      {slot.determination_pending && <p className="mt-1 rounded-md bg-waitBg p-2 text-xs text-waitInk" data-testid={`slot-pending-${slot.id}`}>{t('docs.determination_pending')}</p>}
      {slot.inherited_approval && <p className="mt-1 text-xs text-mute" data-testid={`slot-inherited-${slot.id}`}>{t('docs.inherited_approval')}</p>}
      {slot.shared_with && (
        <p className="mt-1 text-xs text-mute" data-testid={`slot-shared-${slot.id}`}>
          {slot.shared_with.owner === 'task' ? t('docs.shared_task', { code: slot.shared_with.task_code ?? '' }) : t('docs.shared_record', { key: slot.shared_with.register_key ?? '' })}
          {slot.shared_with.has_file && ['uploaded', 'in_review', 'approved'].includes(slot.shared_with.status ?? '') ? ` · ${t('docs.shared_filled')}` : ''}
        </p>
      )}
      {slot.status === 'rejected' && slot.reject_reason && <p className="mt-1 text-sm text-lateInk" data-testid={`slot-reject-${slot.id}`}>{slot.reject_reason}</p>}
      {slot.blank_form_file_id && <button type="button" className="mt-1 text-xs text-link hover:underline" data-testid={`slot-blank-${slot.id}`} onClick={() => void downloadDocument(slot.blank_form_file_id as string)}>{t('docs.blank_form')}</button>}
      {(() => {
        // Q-02: in review the photos are decided one by one; a rejected photo leaves the current set and stays here with its reason
        const toReview = (list: typeof slot.files) => list.map((f) => ({ id: f.id, original_name: f.original_name, mime_type: f.mime_type ?? '', qc_status: f.qc_status ?? 'pending', qc_reason: f.qc_reason }));
        const rejected = slot.review_required ? slot.files.filter((f) => !f.is_current && f.qc_status === 'rejected') : [];
        const reviewing = slot.review_required && !!review && ['in_review', 'approved'].includes(slot.status) && current.length + rejected.length > 0;
        return (
          <>
            {reviewing && review ? (
              <PhotoReview taskId={review.taskId} siteId={review.siteId} slotId={slot.id} version={review.version} canDecide={review.canDecide && slot.status === 'in_review'} files={toReview([...current, ...rejected])} />
            ) : (
              <ul className="mt-1 space-y-1 text-sm text-mute">{current.map((f) => fileLine(f, false))}</ul>
            )}
            {!reviewing && rejected.length > 0 && <PhotoReview taskId={review?.taskId ?? ''} slotId={slot.id} files={toReview(rejected)} canDecide={false} />}
          </>
        );
      })()}
      {slot.review_required && slot.photo_review && slot.photo_review !== 'none' && (
        <p className="mt-1 text-xs text-mute" data-testid={`slot-photo-review-${slot.id}`}>{t(`photoqc.slot.${slot.photo_review}`)}</p>
      )}
      {generate && !slot.candidate_label && <GeneratedCopy slot={slot} generate={generate} />}
      {generate && !slot.candidate_label && <GenerateButton slot={slot} generate={generate} />}
      {older.length > 0 && (
        <div className="mt-1">
          <button type="button" className="inline-flex items-center gap-1 text-xs text-link" aria-expanded={history} data-testid={`slot-history-${slot.id}`} onClick={() => setHistory(!history)}><History size={12} />{t('docs.history', { count: older.length })}</button>
          {history && <ul className="mt-1 space-y-1 border-s border-line ps-2 text-sm text-mute" data-testid={`slot-history-list-${slot.id}`}>{older.map((f) => fileLine(f, true))}</ul>}
        </div>
      )}
      {canUpload && needsMarks && (
        <div className="mt-2 flex flex-wrap gap-3 text-xs" data-testid={`slot-marks-${slot.id}`}>
          {slot.needs_signature && <label className="flex items-center gap-1"><input type="checkbox" data-testid={`slot-mark-signed-${slot.id}`} checked={signed} onChange={(e) => setSigned(e.target.checked)} />{t('docs.mark_signed')}</label>}
          {slot.needs_stamp && <label className="flex items-center gap-1"><input type="checkbox" data-testid={`slot-mark-stamped-${slot.id}`} checked={stamped} onChange={(e) => setStamped(e.target.checked)} />{t('docs.mark_stamped')}</label>}
        </div>
      )}
      {canUpload && (
        <div className="mt-2 flex flex-wrap gap-2">
          <label data-testid={`slot-drop-${slot.id}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}
            className={`flex min-w-48 flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed p-2 text-sm ${over ? 'border-accent bg-accentSoft' : 'border-line text-mute hover:bg-hover'}`}>
            <FileUp size={14} />{t('drawer.drop')}
            <input type="file" className="sr-only" accept={acceptOf(slot) || undefined} data-testid={`slot-input-${slot.id}`} onChange={(e) => { const f = e.target.files?.[0]; if (f) give(f); e.target.value = ''; }} />
          </label>
          {camera(slot) && <PhotoCamera testid={`slot-camera-btn-${slot.id}`} onFile={(f) => give(f, true)} />}
          {annotateOk && (
            <>
              <button type="button" className="btn text-sm" data-testid={`slot-annotate-open-${slot.id}`} title={t('capture.annotate_title')} onClick={() => annRef.current?.click()}><Pencil size={14} />{t('capture.annotate')}</button>
              <input ref={annRef} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden="true" data-testid={`slot-annotate-input-${slot.id}`}
                onChange={(e) => { const f = e.target.files?.[0]; if (f && f.type.startsWith('image/')) setAnnotate(f); e.target.value = ''; }} />
            </>
          )}
          {videoOk && <RecordVideo formats={fmts.length ? (slot.formats ?? []) : ['webm']} testid={`slot-video-${slot.id}`} onFile={give} />}
          {annotate && (
            <AnnotatePhoto file={annotate} testid={`slot-annotate-${slot.id}`}
              onUse={(f) => { setAnnotate(null); give(f); }} onCancel={() => setAnnotate(null)} />
          )}
        </div>
      )}
      {canUpload && !slot.conditional && (
        <details className="mt-1 text-xs">
          <summary className="cursor-pointer text-mute">{t('docs.more')}</summary>
          <div className="mt-1 flex gap-2">
            <input className="input py-1 text-sm" aria-label={t('docs.candidate_label')} placeholder={t('docs.candidate_label')} data-testid={`slot-candidate-input-${slot.id}`} value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} />
            <button type="button" className="btn text-sm" data-testid={`slot-add-candidate-${slot.id}`} disabled={!label.trim() || busy} onClick={() => { onAddCandidate(label.trim()); setLabel(''); }}><Plus size={12} />{t('docs.add_candidate')}</button>
          </div>
        </details>
      )}
      {slot.status === 'not_required' && (
        <button type="button" className="btn mt-2 text-sm" data-testid={`slot-declare-${slot.id}`} disabled={busy} onClick={onDeclare}><Plus size={14} />{t('docs.declare')}</button>
      )}
    </li>
  );
}

interface Pending { file: File; slotId: string | '' }

/** Several files dropped at once: the type of each is suggested from its name and confirmed here, then they are uploaded one by one. */
function SuggestDialog({ task, files, slots, onClose, onUpload }: { task: string; files: File[]; slots: DocumentSlot[]; onClose: () => void; onUpload: (p: Pending[]) => void }) {
  const { t, i18n } = useTranslation();
  const [rows, setRows] = useState<Pending[] | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    const best = (items: SlotSuggestion[], i: number): string => { const top = items[i]?.suggestions[0]; return top && top.score >= 0.5 ? top.slot_id : ''; };
    void suggestSlots(task, files.map((f) => f.name))
      .then((items) => live && setRows(files.map((file, i) => ({ file, slotId: best(items, i) }))))
      .catch(() => live && setRows(files.map((file) => ({ file, slotId: '' }))))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [task, files]);
  const label = (s: DocumentSlot) => `${s.doc_code} · ${(i18n.language === 'ar' && s.name_ar) || s.name_en}${s.candidate_label ? ` (${s.candidate_label})` : ''}`;
  return (
    <FormDialog open onClose={onClose} title={t('docs.suggest_title')} description={t('docs.suggest_help')} testid="suggest-dialog" withReason={false} wide
      submitTestid="suggest-confirm" submitLabel={t('docs.upload_n', { count: rows?.filter((r) => r.slotId).length ?? 0 })} disabled={loading || !rows || !rows.some((r) => r.slotId)} onSubmit={() => rows && onUpload(rows.filter((r) => r.slotId))}>
      {loading || !rows ? <p>{t('common.loading')}</p> : (
            <ul className="space-y-2">
              {rows.map((r, i) => (
                <li key={`${r.file.name}-${i}`} className="flex flex-wrap items-center gap-2">
                  <span className="mono min-w-0 flex-1 truncate" title={r.file.name}>{r.file.name}</span>
                  <select className="input w-64" aria-label={t('docs.choose_type', { name: r.file.name })} data-testid={`suggest-select-${i}`} value={r.slotId}
                    onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, slotId: e.target.value } : x)))}>
                    <option value="">{t('docs.skip')}</option>
                    {slots.map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}
                  </select>
                </li>
              ))}
            </ul>
          )}
    </FormDialog>
  );
}

/** The Documents tab of a task: one named slot per required document (owner-answers-2026-11-04.md "Upload UI"). */
export function DocSlots({ task, edit }: { task: TaskDetail; edit: boolean }) {
  return <SlotList slots={task.slots as DocumentSlot[]} target={taskTarget(task)} edit={edit} suggestFor={task.id} review={{ taskId: task.id, siteId: task.site_id, canDecide: (task.allowed_actions ?? []).some((a) => a.action === 'review' || a.action === 'approve') }} generate={{ siteId: task.site_id, siteCode: task.site_code, taskCode: task.task_code }} />;
}

/**
 * The named slots of a task or of a register record (Q131): drag, click or camera into a slot, versions, withdraw, "this document applies", candidates.
 * `suggestFor`: the task whose multi-file suggestion endpoint is used (records have none: one file per slot).
 */
export function SlotList({ slots, target, edit, suggestFor, generate, review }: { slots: DocumentSlot[]; target: SlotTarget; edit: boolean; suggestFor?: string; generate?: GenerateContext; review?: PhotoReviewContext }) {
  const { t } = useTranslation();
  const toast = useToast();
  const up = useSlotUpload(target), del = useWithdrawFile(target), add = useAddSlot(target);
  const [multi, setMulti] = useState<File[] | null>(null);
  const [over, setOver] = useState(false);
  // Q226: a slot whose rule waits for a determination is shown with the active slots ("pending determination"), not as a confirmed "not required"
  const active = slots.filter((s) => s.status !== 'not_required' || s.determination_pending);
  const optional = slots.filter((s) => s.status === 'not_required' && !s.determination_pending);
  const uploadable = active.filter((s) => slotUploadable(s, edit));
  const send = (slot: DocumentSlot, file: File, marks?: { signed: boolean; stamped: boolean }, replaceGroup?: string, fromCamera?: boolean): Promise<boolean> => {
    const pre = precheck(t, slot, file);
    if (pre) { toast(`${file.name}: ${pre}`, 'err'); return Promise.resolve(false); }
    return up.mutateAsync({ slot, file, marks, replaceGroup, fromCamera }).then(() => true, (e) => { toast(`${file.name}: ${uploadMessage(t, e, slot)}`, 'err'); return false; });
  };
  const sendMany = async (rows: Pending[]) => {
    setMulti(null);
    let ok = 0;
    for (const r of rows) { const s = slots.find((x) => x.id === r.slotId); if (s && (await send(s, r.file))) ok++; }
    if (ok) toast(t('docs.uploaded_n', { count: ok }));
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); const fs = [...e.dataTransfer.files]; if (fs.length && uploadable.length) setMulti(fs); };
  const busy = up.isPending || del.isPending || add.isPending;
  const act = (p: Promise<unknown>) => void p.catch((e) => toast(uploadMessage(t, e), 'err'));
  return (
    <>
      {edit && suggestFor && uploadable.length > 1 && (
        <label data-testid="docs-multi-drop" onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}
          className={`mb-2 flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed p-3 text-sm ${over ? 'border-accent bg-accentSoft' : 'border-line text-mute hover:bg-hover'}`}>
          <FileUp size={14} />{t('docs.multi_drop')}
          <input type="file" multiple className="sr-only" data-testid="docs-multi-input" onChange={(e) => { const fs = [...(e.target.files ?? [])]; if (fs.length) setMulti(fs); e.target.value = ''; }} />
        </label>
      )}
      <ul className="space-y-2" data-testid="slot-list">
        {active.map((s) => (
          <SlotCard key={s.id} slot={s} canUpload={slotUploadable(s, edit)} busy={busy}
            generate={generate} review={review}
            onFile={(f, m, cam) => void send(s, f, m, undefined, cam)}
            onReplace={(f, group) => void send(s, f, undefined, group)}
            onWithdraw={(fileId) => act(del.mutateAsync({ slotId: s.id, fileId }))}
            onDeclare={() => act(add.mutateAsync({ doc_code: s.doc_code, candidate_label: s.candidate_label ?? null }))}
            onAddCandidate={(label) => act(add.mutateAsync({ doc_code: s.doc_code, candidate_label: label }))} />
        ))}
        {!slots.length && <li className="text-mute">{t('drawer.no_slots')}</li>}
      </ul>
      {optional.length > 0 && (
        <details className="mt-3" data-testid="slot-optional">
          <summary className="cursor-pointer text-sm text-mute">{t('docs.optional', { count: optional.length })}</summary>
          <ul className="mt-2 space-y-2">
            {optional.map((s) => (
              <SlotCard key={s.id} slot={s} canUpload={false} busy={busy} onFile={() => undefined} onWithdraw={() => undefined}
                onDeclare={() => act(add.mutateAsync({ doc_code: s.doc_code, candidate_label: s.candidate_label ?? null }))} onAddCandidate={() => undefined} />
            ))}
          </ul>
        </details>
      )}
      {multi && suggestFor && <SuggestDialog task={suggestFor} files={multi} slots={uploadable} onClose={() => setMulti(null)} onUpload={(rows) => void sendMany(rows)} />}
    </>
  );
}
