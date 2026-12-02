import { Download } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { downloadDocument, type DocumentListItem } from '@/api/documents';
import { useUiFeatures } from '@/api/uiFeatures';
import { ListDetail } from './ListDetail';
import { useToast } from './Toast';

const TONE: Record<string, string> = { approved: 'bg-doneBg text-doneInk', uploaded: 'bg-openBg text-openInk', in_review: 'bg-waitBg text-waitInk', rejected: 'bg-lateBg text-lateInk', missing: 'bg-lockBg text-lockInk', not_required: 'bg-lockBg text-lockInk' };

/** V-3 follow-up (documents): the documents of the tab as one list with the chosen file open beside it. Read only: the pane shows
 *  what the table already shows, plus the download the table already offers; the same rows, the same filters. */
export function DocumentsListDetail({ rows }: { rows: DocumentListItem[] }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ui = useUiFeatures();
  const [sp, setSp] = useSearchParams();
  const name = (r: DocumentListItem) => (i18n.language === 'ar' && r.doc_name_ar) || r.doc_name_en;
  const items = useMemo(() => rows.map((r) => ({
    id: r.file.id,
    title: `${name(r)}${r.candidate_label ? ` (${r.candidate_label})` : ''} · v${r.file.version}`,
    sub: [r.site_code, r.stage_code, r.task_code].filter(Boolean).join(' · '),
    badge: <span className={`chip ${TONE[r.slot_status]}`}>{t(`slotStatus.${r.slot_status}`)}</span>,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [rows, t, i18n.language]);
  const sel = sp.get('ld') ?? '';
  const select = (id: string) => setSp((p) => { const n = new URLSearchParams(p); if (id) n.set('ld', id); else n.delete('ld'); return n; }, { replace: true });
  const pane = (id: string) => {
    const r = rows.find((x) => x.file.id === id);
    if (!r) return null;
    const dl = () => void downloadDocument(r.file.id).catch(() => toast(t('errors.generic'), 'err'));
    return (
      <div className="space-y-2" data-testid="docs-ld-detail">
        <h2 className="text-lg font-bold">{name(r)}{r.candidate_label ? <span className="font-normal text-mute"> ({r.candidate_label})</span> : null}</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm text-mute">
          <span className={`chip ${TONE[r.slot_status]}`}>{t(`slotStatus.${r.slot_status}`)}</span>
          <span className="chip bg-card2">v{r.file.version}</span>
          {!r.file.is_current && <span className="text-xs" data-testid={`docs-ld-superseded-${r.file.id}`}>{t('docs.superseded')}</span>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {r.site_code && <><dt className="text-mute">{t('docs.c_site')}</dt><dd className="mono">{r.site_code}</dd></>}
          {r.stage_code && <><dt className="text-mute">{t('docs.c_stage')}</dt><dd>{r.stage_code}</dd></>}
          {r.task_code && <><dt className="text-mute">{t('docs.c_task')}</dt><dd className="mono">{r.task_code}</dd></>}
          <dt className="text-mute">{t('docs.c_uploaded')}</dt><dd>{r.file.uploaded_by?.display_name} · {r.file.uploaded_at.slice(0, 10)}</dd>
          {r.file.approved_date && <><dt className="text-mute">{t('docs.c_approved')}</dt><dd className="mono">{r.file.approved_date}</dd></>}
        </dl>
        <button type="button" className="btn inline-flex items-center gap-1" data-testid={`docs-ld-dl-${r.file.id}`} title={r.file.download_name} onClick={dl}><Download size={14} aria-hidden /><span className="mono">{r.file.download_name ?? r.file.original_name}</span></button>
      </div>
    );
  };
  return <ListDetail testid="docs-ld" items={items} selected={sel} onSelect={select} detail={pane} width={ui.list_detail?.width ?? 'medium'} openFirst={ui.list_detail?.open_first === true}
    listLabel={t('listDetailDocs.list')} paneLabel={t('listDetailDocs.pane')} />;
}
