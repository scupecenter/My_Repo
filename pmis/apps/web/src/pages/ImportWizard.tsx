import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { useBatches, useTemplates } from '@/api/registers';
import { batchPath, type ImportBatch, type Template } from '@/api/types';
import { PageHeader } from '@/components/PageHeader';
import { TemplateUploadDialog } from '@/components/TemplateUploadDialog';
import { ImportWizardCheck } from './ImportWizardCheck';

/**
 * FR-16: the smart import wizard shell (`/templates/wizard`). It only walks the existing steps in one place and links to the screens that do the work, so no rule or right
 * is repeated here: 1 pick the template and upload (the same dialog), 2 names that need a decision (the name mapping screen), 3 check and fix the refused rows and approve the valid
 * ones (the batch page: DI-11 fix, DI-12 approve the valid rows, DI-13 error report), 4 follow the batches that were sent.
 */
const kindOf = (x: Template): NonNullable<Template['template_kind']> => x.template_kind ?? (x.stream ? 'stream' : x.register_key ? 'register' : 'master');

export function ImportWizard() {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const templates = useTemplates();
  const open = useBatches({ status: 'validated', template_id: '', register_key: '', stream: '' });
  const sent = useBatches({ status: 'in_approval', template_id: '', register_key: '', stream: '' });
  const [pick, setPick] = useState('');
  const [uploadFor, setUploadFor] = useState<Template | null>(null);
  const all = (templates.data ?? []).filter((x) => x.register_key || x.stream || x.template_kind === 'master' || x.template_kind === 'sites');
  const nameOf = (x: { name_en: string; name_ar?: string | null }) => (i18n.language === 'ar' && x.name_ar) || x.name_en;
  const chosen = all.find((x) => x.template_id === pick) ?? null;
  const row = (b: ImportBatch) => (
    <li key={b.id}><Link className="underline" data-testid={`wiz-batch-${b.id}`} to={batchPath(b)}>{b.file_name ?? b.id}</Link></li>
  );
  const step = (n: number, key: string, body: React.ReactNode) => (
    <section className="card space-y-2 p-4" data-testid={`wiz-step-${n}`}>
      <h2 className="font-bold"><span className="chip me-2 bg-card2">{n}</span>{t(`wizard.step${n}`)}</h2>
      <p className="text-sm text-mute">{t(`wizard.${key}`)}</p>
      {body}
    </section>
  );
  return (
    <div data-testid="page-import-wizard" className="space-y-3">
      <PageHeader title={t('wizard.title')} subtitle={t('wizard.subtitle')} />
      {step(1, 'step1_note', (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">{t('wizard.template')}
            <select className="input mt-1 font-normal" data-testid="wiz-template" value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">{t('wizard.choose')}</option>
              {all.map((x) => <option key={x.template_id} value={x.template_id}>{nameOf(x)}</option>)}
            </select>
          </label>
          <button className="btn btn-primary" data-testid="wiz-upload" disabled={!chosen} onClick={() => chosen && setUploadFor(chosen)}>{t('wizard.upload')}</button>
          {chosen && kindOf(chosen) === 'register' && <div className="basis-full"><ImportWizardCheck templateId={chosen.template_id} /></div>}
        </div>
      ))}
      {step(2, 'step2_note', <Link className="btn" data-testid="wiz-names" to="/admin/settings/data/mapping">{t('wizard.open_names')}</Link>)}
      {step(3, 'step3_note', (
        <ul className="list-disc ps-5 text-sm" data-testid="wiz-open">
          {(open.data?.items ?? []).map(row)}
          {!(open.data?.items ?? []).length && <li className="list-none text-mute">{t('wizard.none_open')}</li>}
        </ul>
      ))}
      {step(4, 'step4_note', (
        <ul className="list-disc ps-5 text-sm" data-testid="wiz-sent">
          {(sent.data?.items ?? []).map(row)}
          {!(sent.data?.items ?? []).length && <li className="list-none text-mute">{t('wizard.none_sent')}</li>}
        </ul>
      ))}
      {uploadFor && <TemplateUploadDialog open onClose={() => setUploadFor(null)} templateId={uploadFor.template_id} templateName={nameOf(uploadFor)} kind={kindOf(uploadFor) === 'stream' ? 'stream' : kindOf(uploadFor) === 'master' ? 'master' : kindOf(uploadFor) === 'sites' ? 'sites' : 'register'}
        onDone={(b) => { setUploadFor(null); nav(batchPath(b, uploadFor.register_key)); }} />}
    </div>
  );
}
