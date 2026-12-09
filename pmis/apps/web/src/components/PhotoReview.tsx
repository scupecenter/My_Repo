import { Check, ImageOff, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchBlob } from '@/api/client';
import { useDecidePhotos } from '@/api/documents';
import { useToast } from './Toast';

export interface ReviewFile { id: string; original_name: string; mime_type: string; qc_status: 'pending' | 'accepted' | 'rejected'; qc_reason?: string | null }

/** Q-02: the thumbnail of one stored photo (object URL through the session); an icon when it has none. */
export function PhotoThumb({ id, name, testid }: { id: string; name: string; testid?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let url: string | null = null, live = true;
    void fetchBlob(`/media/items/document_file/${id}/thumbnail`, { size: 'medium' })
      .then((b) => { if (!live) return; url = URL.createObjectURL(b); setSrc(url); })
      .catch(() => live && setFailed(true));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [id]);
  return (
    <span className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-md bg-card2" data-testid={testid}>
      {src ? <img src={src} alt={name} className="h-full w-full object-cover" /> : <ImageOff size={20} className="text-mute" aria-label={failed ? name : undefined} />}
    </span>
  );
}

const TONE: Record<string, string> = { pending: 'bg-waitBg text-waitInk', accepted: 'bg-doneBg text-doneInk', rejected: 'bg-lateBg text-lateInk' };

/**
 * Per-photo accept / reject of one slot in review (a rejection needs a reason). One batch: the accepted photos are locked, any rejection returns
 * the task with this slot reopened. Large touch targets so it works on a phone.
 */
export function PhotoReview({ taskId, siteId, slotId, version, files, canDecide, onDone }: {
  taskId: string; siteId?: string; slotId: string; version?: number; files: ReviewFile[]; canDecide: boolean; onDone?: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const decide = useDecidePhotos(taskId, siteId);
  const [pick, setPick] = useState<Record<string, 'accept' | 'reject'>>({});
  const [why, setWhy] = useState<Record<string, string>>({});
  const open = files.filter((f) => f.qc_status === 'pending');
  const rows = Object.entries(pick).filter(([id]) => open.some((f) => f.id === id));
  const missing = rows.some(([id, d]) => d === 'reject' && !(why[id] ?? '').trim());
  const submit = () => {
    const decisions = rows.map(([file_id, d]) => ({ file_id, decision: d, ...(d === 'reject' ? { reason: (why[file_id] ?? '').trim() } : {}) }));
    decide.mutate({ slotId, version, decisions }, {
      onSuccess: (r) => { toast(r.returned ? t('photoqc.returned') : t('photoqc.saved')); setPick({}); setWhy({}); onDone?.(); },
      onError: (e) => toast(e.message || t('photoqc.failed'), 'err'),
    });
  };
  return (
    <div className="mt-2" data-testid={`photo-review-${slotId}`}>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
        {files.map((f) => {
          const d = pick[f.id];
          return (
            <li key={f.id} className="rounded-md border border-line p-1.5" data-testid={`photo-${f.id}`} data-qc={f.qc_status}>
              <PhotoThumb id={f.id} name={f.original_name} />
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <span className={`chip ${TONE[f.qc_status]}`} data-testid={`photo-qc-${f.id}`}>{t(`photoqc.status.${f.qc_status}`)}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-mute" title={f.original_name}>{f.original_name}</span>
              </div>
              {f.qc_status === 'rejected' && f.qc_reason && <p className="mt-1 text-xs text-lateInk" data-testid={`photo-reason-${f.id}`}>{f.qc_reason}</p>}
              {canDecide && f.qc_status === 'pending' && (
                <>
                  <div className="mt-1 grid grid-cols-2 gap-1">
                    <button type="button" className={`btn min-h-11 justify-center text-sm ${d === 'accept' ? 'bg-doneBg text-doneInk' : ''}`} aria-pressed={d === 'accept'} data-testid={`photo-accept-${f.id}`}
                      onClick={() => setPick({ ...pick, [f.id]: 'accept' })}><Check size={16} />{t('photoqc.accept')}</button>
                    <button type="button" className={`btn min-h-11 justify-center text-sm ${d === 'reject' ? 'bg-lateBg text-lateInk' : ''}`} aria-pressed={d === 'reject'} data-testid={`photo-reject-${f.id}`}
                      onClick={() => setPick({ ...pick, [f.id]: 'reject' })}><X size={16} />{t('photoqc.reject')}</button>
                  </div>
                  {d === 'reject' && (
                    <input className="input mt-1 w-full py-1 text-sm" aria-label={t('photoqc.reason')} placeholder={t('photoqc.reason')} maxLength={2000} data-testid={`photo-why-${f.id}`}
                      value={why[f.id] ?? ''} onChange={(e) => setWhy({ ...why, [f.id]: e.target.value })} />
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {canDecide && open.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" className="btn min-h-11 text-sm" data-testid={`photo-accept-all-${slotId}`} onClick={() => setPick(Object.fromEntries(open.map((f) => [f.id, 'accept' as const])))}>{t('photoqc.accept_all')}</button>
          <button type="button" className="btn-primary min-h-11 text-sm" data-testid={`photo-submit-${slotId}`} disabled={rows.length === 0 || missing || decide.isPending} onClick={submit}>{t('photoqc.submit', { count: rows.length })}</button>
          {missing && <span className="text-xs text-lateInk" data-testid={`photo-need-reason-${slotId}`}>{t('photoqc.need_reason')}</span>}
        </div>
      )}
    </div>
  );
}
