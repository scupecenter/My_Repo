import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { useArchivePlanSheet, useCreatePlanSheet, usePlanSheets } from '@/api/plans';
import { useUiFeatures } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/** PM-1 (contract 0.15.2400): the plan sheets of a site. Upload a PDF or image, open the viewer, archive with a reason. */
export function SitePlans() {
  const { siteId = '' } = useParams();
  const { t } = useTranslation();
  const toast = useToast();
  const pm = useUiFeatures().plan_markup;
  const q = usePlanSheets(siteId);
  const create = useCreatePlanSheet(siteId);
  const archive = useArchivePlanSheet(siteId);
  const fileRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [archiving, setArchiving] = useState<string | null>(null);

  if (pm && !pm.enabled) {
    return <p className="card p-4 text-mute" data-testid="plans-off">{t('plans.off')}</p>;
  }
  const upload = () => {
    const f = fileRef.current?.files?.[0];
    if (!f || !title.trim()) return;
    create.mutate({ file: f, title: title.trim(), pageCount: 1 }, { onSuccess: () => { setTitle(''); if (fileRef.current) fileRef.current.value = ''; toast(t('settings.audited')); } });
  };
  return (
    <div className="space-y-4" data-testid="page-site-plans">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={`/sites/${siteId}`} className="btn">{t('plans.back_site')}</Link>
        <h1 className="text-lg font-bold">{t('plans.title')}</h1>
      </div>
      <section className="card space-y-3 p-4" data-testid="plan-upload">
        <h2 className="font-bold">{t('plans.upload')}</h2>
        <p className="text-sm text-mute">{t('plans.upload_note')}</p>
        <input className="input min-h-11 w-full" data-testid="plan-title" aria-label={t('plans.title_ph')} placeholder={t('plans.title_ph')} value={title} onChange={(e) => setTitle(e.target.value)} />
        <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="min-h-11" data-testid="plan-file" />
        {create.isError && <p role="alert" className="text-lateInk">{errText(create.error, t)}</p>}
        <button type="button" className="btn btn-accent min-h-11" data-testid="plan-upload-btn" disabled={create.isPending || !title.trim()} onClick={upload}>{t('plans.upload_btn')}</button>
      </section>
      {q.isError && <p role="alert" className="card p-4 text-lateInk" data-testid="plans-error">{errText(q.error, t)}</p>}
      <ul className="grid gap-3 md:grid-cols-2" data-testid="plan-list">
        {(q.data?.items ?? []).map((s) => (
          <li key={s.id} className="card flex items-center gap-3 p-4" data-testid={`plan-${s.id}`}>
            <div className="min-w-0 flex-1">
              <Link to={`/plans/${s.id}`} className="block truncate font-bold text-accent" data-testid={`plan-open-${s.id}`}>{s.title}</Link>
              <p className="text-sm text-mute">{t('plans.meta', { pages: s.page_count, pins: s.pin_count, markups: s.markup_count })}</p>
            </div>
            <button type="button" className="btn min-h-11" data-testid={`plan-archive-${s.id}`} onClick={() => setArchiving(s.id)}>{t('common.archive')}</button>
          </li>
        ))}
        {q.data && q.data.items.length === 0 && <li className="card p-4 text-mute" data-testid="plans-empty">{t('plans.empty')}</li>}
      </ul>
      {archiving && (
        <FormDialog open onClose={() => setArchiving(null)} testid="plan-archive-dialog" title={t('common.archive')} busy={archive.isPending}
          error={archive.isError ? errText(archive.error, t) : null}
          onSubmit={(reason) => archive.mutate({ sheetId: archiving, reason }, { onSuccess: () => { setArchiving(null); toast(t('settings.audited')); } })} />
      )}
    </div>
  );
}
