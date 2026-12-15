import { useTranslation } from 'react-i18next';
import { useArchiveRows, DOC_STATUSES, type LibraryDocStatus } from '@/api/library';
import { StateChip } from '@/components/TableKit';

/** The lifecycle status chip and the per-site document lifecycle, shared by the Library archive page and a site's Documents tab. Owned in components so components never import from pages; the archive page re-exports them. */
/** The colour of a lifecycle status (green is kept for "approved", the completed state). */
export const STATUS_TONE: Record<LibraryDocStatus, string> = {
  due: 'bg-waitBg text-waitInk', generated: 'bg-openBg text-openInk', signed_uploaded: 'bg-accentSoft text-accentText', in_review: 'bg-openBg text-openInk',
  approved: 'bg-doneBg text-doneInk', rejected: 'bg-lateBg text-lateInk', superseded: 'bg-lockBg text-lockInk',
};
export function StatusChip({ status }: { status: LibraryDocStatus }) {
  const { t } = useTranslation();
  return <StateChip tone={STATUS_TONE[status]} testid="lib-status" stateAttr={status}>{t(`lib.status.${status}`)}</StateChip>;
}

/** W5-5: the lifecycle of every document of a site, shown on its Documents tab (the same rows as the Archive). */
export function SiteLifecycle({ siteId }: { siteId: string }) {
  const { t, i18n } = useTranslation();
  const rows = useArchiveRows({ site_id: siteId });
  const items = rows.data?.pages.flatMap((p) => p.items) ?? [];
  if (!rows.data || !items.length) return null;
  const by = new Map<LibraryDocStatus, number>();
  for (const r of items) by.set(r.status, (by.get(r.status) ?? 0) + 1);
  return (
    <section className="card mb-3 p-3" data-testid="site-doc-lifecycle" aria-labelledby="site-doc-lifecycle-h">
      <h3 id="site-doc-lifecycle-h" className="font-bold">{t('lib.lifecycle')}</h3>
      <p className="text-xs text-mute">{t('lib.lifecycle_note')}</p>
      <div className="mt-2 flex flex-wrap gap-1" data-testid="site-doc-lifecycle-counts">
        {DOC_STATUSES.filter((s) => by.get(s)).map((s) => <span key={s} className={`chip ${STATUS_TONE[s]}`} data-testid={`site-doc-lifecycle-${s}`}>{t(`lib.status.${s}`)} · {by.get(s)}</span>)}
      </div>
      <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
        {items.map((r) => (
          <li key={r.key} className="flex items-center gap-2" data-testid={`site-doc-life-${r.doc_code}`}>
            <span className="mono">{r.doc_code}</span><span className="flex-1 truncate">{(i18n.language === 'ar' && r.doc_name_ar) || r.doc_name_en}{r.doc_number ? ` · ${r.doc_number}` : ''}</span><StatusChip status={r.status} />
          </li>
        ))}
      </ul>
    </section>
  );
}
