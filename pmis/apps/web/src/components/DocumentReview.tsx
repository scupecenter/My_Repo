import { useState } from 'react';
import { GitCompareArrows, Stamp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useDocCompare, useDocStamp, useDocStamps, type StampType, type VersionReview } from '@/api/documentReview';
import { AskAboutRecordButton } from '@/components/AskAboutRecord';
import { useMyProfile } from '@/api/profile';
import { QueryFallback } from '@/components/States';
import { Select } from '@/components/ui/Select';

export interface ReviewableFile {
  id: string; version: number; original_name: string;
  uploaded_by?: { id: string; display_name: string } | null;
}

const STAMP_TYPES: StampType[] = ['reviewed', 'approved', 'rejected', 'commented'];
const STATE_TONE: Record<string, string> = { approved: 'bg-doneBg text-doneInk', rejected: 'bg-lateBg text-lateInk', pending: 'bg-waitBg text-waitInk' };

/**
 * GAP2-08: the review panel of one document file. Multi-reviewer stamps
 * (reviewed/approved/rejected/commented per round, minimum-reviewer state)
 * and a compare of this file against another version of the slot
 * (metadata diff + added/removed-word redlines from the extracted text).
 */
export function DocumentReview({ file, others }: { file: ReviewableFile; others: ReviewableFile[] }) {
  const { t } = useTranslation();
  const me = useMyProfile();
  const stamps = useDocStamps(file.id);
  const stamp = useDocStamp(file.id);
  const compare = useDocCompare();
  const [stampType, setStampType] = useState<StampType>('reviewed');
  const [note, setNote] = useState('');
  const [round, setRound] = useState(1);
  const [withId, setWithId] = useState('');
  const [review, setReview] = useState<VersionReview | null>(null);
  // The server refuses the uploader's own approve stamp (9120); the option is not offered, and the refusal text shows if it still arrives.
  const selfUploaded = !!me.data?.id && file.uploaded_by?.id === me.data.id;
  const stampTypes = selfUploaded ? STAMP_TYPES.filter((k) => k !== 'approved') : STAMP_TYPES;
  const err = (e: unknown) => (e instanceof ApiError && /cannot approve-stamp their own file/.test(e.message) ? t('docReview.error_self_approve') : t('docReview.failed'));
  const runCompare = () => {
    if (!withId) return;
    compare.mutate({ file_id: file.id, compare_file_id: withId }, { onSuccess: setReview });
  };
  const save = () => {
    stamp.mutate({ stamp_type: stampType, note: note.trim() || undefined, round, review_id: review?.id ?? null });
    setNote('');
  };
  return (
    <div className="mt-2 w-full rounded-md border border-line bg-card2 p-2 text-sm" data-testid={`doc-review-${file.id}`}>
      <h4 className="flex items-center gap-2 font-semibold"><Stamp size={14} aria-hidden />{t('docReview.title')}</h4>
      <AskAboutRecordButton kind="document" id={file.id} />
      {!stamps.data ? (
        <QueryFallback queries={[stamps]} testid={`doc-stamps-loading-${file.id}`} />
      ) : (
        <>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className={`chip ${STATE_TONE[stamps.data.state] ?? 'bg-card2'}`} data-testid={`doc-review-state-${file.id}`}>{t(`docReview.state_${stamps.data.state}`)}</span>
            <span className="text-xs text-mute" data-testid={`doc-review-counts-${file.id}`}>{t('docReview.counts', { ok: stamps.data.approved_reviewers, min: stamps.data.min_reviewers, rejected: stamps.data.rejected_reviewers })}</span>
          </div>
          <ul className="mt-1 space-y-1" data-testid={`doc-stamps-list-${file.id}`}>
            {stamps.data.items.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2 text-xs" data-testid={`doc-stamp-${s.id}`}>
                <span className="chip bg-card2">{t(`docReview.type_${s.stamp_type}`)}</span>
                <span className="mono">{s.reviewer_id.slice(0, 8)}</span>
                <span>{t('docReview.round_n', { n: s.round })}</span>
                {s.note && <span className="text-mute">{s.note}</span>}
                <span className="text-mute">{s.created_at.slice(0, 10)}</span>
              </li>
            ))}
            {stamps.data.items.length === 0 && <li className="text-xs text-mute" data-testid={`doc-stamps-empty-${file.id}`}>{t('docReview.empty')}</li>}
          </ul>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Select className="rounded border border-line bg-card p-1" data-testid={`doc-stamp-type-${file.id}`} value={stampType} onChange={(e) => setStampType(e.target.value as StampType)}>
              {stampTypes.map((k) => <option key={k} value={k} data-testid={`doc-stamp-opt-${file.id}-${k}`}>{t(`docReview.type_${k}`)}</option>)}
            </Select>
            {selfUploaded && <span className="text-xs text-mute" data-testid={`doc-stamp-self-${file.id}`}>{t('docReview.error_self_approve')}</span>}
            <input className="min-w-24 flex-1 rounded border border-line bg-card p-1" data-testid={`doc-stamp-note-${file.id}`} placeholder={t('docReview.note')} value={note} onChange={(e) => setNote(e.target.value)} />
            <input type="number" min={1} max={1000} className="w-16 rounded border border-line bg-card p-1" data-testid={`doc-stamp-round-${file.id}`} title={t('docReview.round')} value={round} onChange={(e) => setRound(Math.max(1, Number(e.target.value) || 1))} />
            <button type="button" className="btn px-2 py-1 text-xs" data-testid={`doc-stamp-save-${file.id}`} disabled={stamp.isPending} onClick={save}>{t('docReview.save')}</button>
          </div>
          {stamp.isError && <p className="mt-1 text-xs text-lateInk" data-testid={`doc-stamp-error-${file.id}`}>{err(stamp.error)}</p>}
        </>
      )}
      <div className="mt-3 border-t border-line pt-2">
        <h5 className="flex items-center gap-2 text-xs font-semibold"><GitCompareArrows size={12} aria-hidden />{t('docReview.compare_title')}</h5>
        {others.length === 0 ? (
          <p className="mt-1 text-xs text-mute" data-testid={`doc-compare-none-${file.id}`}>{t('docReview.no_other_versions')}</p>
        ) : (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Select className="rounded border border-line bg-card p-1" data-testid={`doc-compare-pick-${file.id}`} value={withId} onChange={(e) => setWithId(e.target.value)}>
              <option value="">{t('docReview.compare_with')}</option>
              {others.map((o) => <option key={o.id} value={o.id}>v{o.version} · {o.original_name}</option>)}
            </Select>
            <button type="button" className="btn px-2 py-1 text-xs" data-testid={`doc-compare-run-${file.id}`} disabled={!withId || compare.isPending} onClick={runCompare}>{t('docReview.compare_run')}</button>
          </div>
        )}
        {compare.isError && <p className="mt-1 text-xs text-lateInk" data-testid={`doc-compare-error-${file.id}`}>{t('docReview.failed')}</p>}
        {review && (
          <div className="mt-2 space-y-1" data-testid={`doc-compare-result-${file.id}`}>
            <p className="text-xs" data-testid={`doc-compare-meta-${file.id}`}>
              {t('docReview.meta_line', {
                vFrom: review.metadata_diff.version.from, vTo: review.metadata_diff.version.to,
                nFrom: review.metadata_diff.original_name.from, nTo: review.metadata_diff.original_name.to,
                sFrom: review.metadata_diff.size_bytes.from, sTo: review.metadata_diff.size_bytes.to,
              })}
              {' · '}{review.same_slot ? t('docReview.same_slot') : t('docReview.other_slot')}
              {review.metadata_diff.sha256_changed ? ` · ${t('docReview.sha_changed')}` : ''}
            </p>
            {!review.text_available && <p className="text-xs text-mute" data-testid={`doc-compare-no-text-${file.id}`}>{t('docReview.no_text')}</p>}
            <p className="text-xs" data-testid={`doc-compare-words-${file.id}`}>{t('docReview.words_line', { added: review.added_words, removed: review.removed_words })}</p>
            <div className="flex flex-wrap gap-1" data-testid={`doc-compare-redlines-${file.id}`}>
              {review.redlines.map((w, i) => (
                <span key={`${w.type}-${i}`} className={`chip ${w.type === 'added' ? 'bg-doneBg text-doneInk' : 'bg-lateBg text-lateInk line-through'}`} data-testid={`doc-redline-${file.id}-${i}`}>{w.text}</span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
