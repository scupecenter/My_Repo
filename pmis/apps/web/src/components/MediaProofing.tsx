import { MapPin, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useAddMediaAnnotation, useDecideMediaAnnotation, useMediaAnnotation, useMediaAnnotations, useResolveMediaAnnotation,
  type AnnotationDecision, type MediaAnnotation,
} from '@/api/annotations';

/**
 * Image/PDF proofing (FT-13): pinned annotations on a stored image or PDF that become actionable subtasks, with approval
 * rounds (approve / request changes / reject). Click the image to drop a pin; on a PDF there is no in-app renderer, so the
 * pin is placed by page number and coordinates instead. Video is not annotated (FT-44).
 */
export function MediaProofing({ kind, mediaId, imageSrc, isPdf }: { kind: 'document_file' | 'snag_photo'; mediaId: string; imageSrc: string | null; isPdf: boolean }) {
  const { t } = useTranslation();
  const list = useMediaAnnotations(kind, mediaId);
  const add = useAddMediaAnnotation(kind, mediaId);
  const decide = useDecideMediaAnnotation(kind, mediaId);
  const resolve = useResolveMediaAnnotation(kind, mediaId);
  const [pin, setPin] = useState<{ x: number; y: number } | null>(null);
  const [pageNo, setPageNo] = useState(1);
  const [xPct, setXPct] = useState(50);
  const [yPct, setYPct] = useState(50);
  const [body, setBody] = useState('');
  const [note, setNote] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const items = list.data?.items ?? [];
  const place = (e: { currentTarget: HTMLDivElement; clientX: number; clientY: number }) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPin({ x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) });
  };
  const submit = () => {
    const at = isPdf ? { x: xPct / 100, y: yPct / 100 } : pin;
    if (!at || !body.trim()) return;
    add.mutate({ page_no: isPdf ? pageNo : 1, x: at.x, y: at.y, body: body.trim() },
      { onSuccess: () => { setPin(null); setBody(''); } });
  };
  const doDecide = (a: MediaAnnotation, decision: AnnotationDecision) => {
    decide.mutate({ id: a.id, decision, note: note.trim() || null }, { onSuccess: () => setNote('') });
  };

  return (
    <section className="space-y-2" data-testid="media-proofing" aria-label={t('proofing.title')}>
      <h3 className="flex items-center gap-1 text-sm font-semibold"><MapPin size={14} aria-hidden /> {t('proofing.title')} ({items.filter((a) => a.status === 'open').length})</h3>
      {imageSrc && (
        <div className="relative cursor-crosshair overflow-hidden rounded bg-card2" data-testid="proofing-stage" onClick={place} role="button" tabIndex={0} aria-label={t('proofing.pin_hint')}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPin({ x: 0.5, y: 0.5 }); } }}>
          <img src={imageSrc} width={1600} height={1200} alt="" className="max-h-[50vh] w-full object-contain" />
          {items.filter((a) => a.page_no === 1).map((a) => (
            <button key={a.id} type="button" data-testid={`proofing-pin-${a.id}`} data-status={a.status}
              className={`absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-xs font-bold text-white ${a.status === 'approved' ? 'bg-doneInk' : a.status === 'resolved' ? 'bg-mute' : 'bg-lateInk'}`}
              style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%` }}
              onClick={(e) => { e.stopPropagation(); setOpenId(openId === a.id ? null : a.id); }} aria-label={a.body}>
              {a.round}
            </button>
          ))}
          {pin && (
            <span className="absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-accent text-xs font-bold text-white"
              style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }} aria-hidden>+</span>
          )}
        </div>
      )}
      {isPdf && <p className="text-xs text-mute" data-testid="proofing-pdf-note">{t('proofing.pdf_note')}</p>}
      <div className="space-y-1 text-sm">
        {isPdf && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs">{t('proofing.page')}
              <input type="number" min={1} value={pageNo} onChange={(e) => setPageNo(Math.max(1, Number(e.target.value) || 1))} className="input ms-1 w-16 py-1" data-testid="proofing-page" />
            </label>
            <label className="text-xs">{t('proofing.x_pct')}
              <input type="number" min={0} max={100} value={xPct} onChange={(e) => setXPct(Math.min(100, Math.max(0, Number(e.target.value) || 0)))} className="input ms-1 w-16 py-1" data-testid="proofing-x" />
            </label>
            <label className="text-xs">{t('proofing.y_pct')}
              <input type="number" min={0} max={100} value={yPct} onChange={(e) => setYPct(Math.min(100, Math.max(0, Number(e.target.value) || 0)))} className="input ms-1 w-16 py-1" data-testid="proofing-y" />
            </label>
          </div>
        )}
        {(pin || isPdf) && (
          <div className="flex gap-2">
            <input className="input flex-1" aria-label={t('proofing.feedback_placeholder')} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('proofing.feedback_placeholder')} data-testid="proofing-body" />
            <button type="button" className="btn" data-testid="proofing-add" disabled={!body.trim() || add.isPending} onClick={submit}>{t('proofing.add')}</button>
            {pin && <button type="button" className="btn px-2" aria-label={t('common.cancel')} onClick={() => setPin(null)}><X size={14} aria-hidden /></button>}
          </div>
        )}
        {add.isError && <p className="text-xs text-lateInk">{t('common.error')}</p>}
      </div>
      <ul className="space-y-2 text-sm">
        {items.map((a) => (
          <AnnotationRow key={a.id} a={a} open={openId === a.id} onToggle={() => setOpenId(openId === a.id ? null : a.id)}
            note={note} setNote={setNote} onDecide={(d) => doDecide(a, d)} onResolve={(r) => resolve.mutate({ id: a.id, resolved: r })} />
        ))}
        {items.length === 0 && !list.isPending && <li className="text-xs text-mute">{t('proofing.empty')}</li>}
      </ul>
    </section>
  );
}

function AnnotationRow({ a, open, onToggle, note, setNote, onDecide, onResolve }: {
  a: MediaAnnotation; open: boolean; onToggle: () => void; note: string; setNote: (s: string) => void;
  onDecide: (d: AnnotationDecision) => void; onResolve: (r: boolean) => void;
}) {
  const { t } = useTranslation();
  const detail = useMediaAnnotation(open ? a.id : null);
  const chip = a.status === 'approved' ? 'bg-doneBg text-doneInk' : a.status === 'resolved' ? 'bg-card2 text-mute' : 'bg-lateBg text-lateInk';
  return (
    <li className="rounded border border-line p-2" data-testid={`proofing-item-${a.id}`} data-status={a.status}>
      <button type="button" className="flex w-full items-start gap-2 text-start" onClick={onToggle}>
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-lateInk text-[11px] font-bold text-white" aria-hidden>{a.round}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{a.body}</span>
          <span className="text-xs text-mute">{t('proofing.pin_at', { page: a.page_no, x: Math.round(a.x * 100), y: Math.round(a.y * 100) })} · {new Date(a.created_at).toLocaleString()}</span>
        </span>
        <span className={`chip ${chip}`}>{t(`proofing.status_${a.status}`)}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-2 border-t border-line pt-2">
          {a.task_id && <p className="text-xs text-mute">{t('proofing.linked_task')}: {a.task_id}</p>}
          {detail.data?.rounds && detail.data.rounds.length > 0 && (
            <ul className="space-y-1 text-xs">
              {detail.data.rounds.map((r) => (
                <li key={r.id}>{t('proofing.round_n', { n: r.round })} — {t(`proofing.decision_${r.decision}`)}{r.note ? `: ${r.note}` : ''} · {new Date(r.decided_at).toLocaleString()}</li>
              ))}
            </ul>
          )}
          {a.status !== 'approved' && (
            <div className="space-y-1">
              <input className="input w-full" aria-label={t('proofing.note_placeholder')} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('proofing.note_placeholder')} data-testid="proofing-note" />
              <div className="flex flex-wrap gap-1">
                <button type="button" className="btn px-2 py-1 text-xs" data-testid="proofing-approve" onClick={() => onDecide('approve')}>{t('proofing.approve')}</button>
                <button type="button" className="btn px-2 py-1 text-xs" data-testid="proofing-request-changes" onClick={() => onDecide('request_changes')}>{t('proofing.request_changes')}</button>
                <button type="button" className="btn px-2 py-1 text-xs" data-testid="proofing-reject" onClick={() => onDecide('reject')}>{t('proofing.reject')}</button>
                {a.status === 'open' && <button type="button" className="btn px-2 py-1 text-xs" data-testid="proofing-resolve" onClick={() => onResolve(true)}>{t('proofing.resolve')}</button>}
                {a.status === 'resolved' && <button type="button" className="btn px-2 py-1 text-xs" data-testid="proofing-reopen" onClick={() => onResolve(false)}>{t('proofing.reopen')}</button>}
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
