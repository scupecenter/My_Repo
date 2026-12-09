import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { usePhotoQueue } from '@/api/documents';
import { PhotoReview } from '@/components/PhotoReview';

/** Q-02: the photo QC queue: slots in review of placements that ask for a per-photo decision, with thumbnails and accept / reject per photo. */
export function PhotoQc() {
  const { t, i18n } = useTranslation();
  const q = usePhotoQueue();
  const items = q.data ?? [];
  return (
    <div className="space-y-3" data-testid="photo-qc-page">
      <h1 className="text-2xl font-bold">{t('photoqc.title')}</h1>
      <p className="text-sm text-mute">{t('photoqc.help')}</p>
      {q.isLoading && <p>{t('common.loading')}</p>}
      {q.data && items.length === 0 && <p className="rounded-md border border-line p-4 text-mute" data-testid="photo-qc-empty">{t('photoqc.empty')}</p>}
      <ul className="space-y-3">
        {items.map((s) => (
          <li key={s.slot_id} className="rounded-md border border-line p-3" data-testid={`photo-qc-slot-${s.slot_id}`}>
            <div className="flex flex-wrap items-center gap-2">
              <Link className="mono text-link hover:underline" to={`/tasks/${s.task_id}`}>{s.site_code} · {s.task_code}</Link>
              <b>{(i18n.language === 'ar' && s.name_ar) || s.name_en}</b>
              {s.candidate_label && <span className="chip bg-card2">{s.candidate_label}</span>}
            </div>
            <PhotoReview taskId={s.task_id} slotId={s.slot_id} version={s.version} canDecide files={s.files} />
          </li>
        ))}
      </ul>
    </div>
  );
}
