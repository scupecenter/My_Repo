import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  useWizardAnalyse, useWizardFile,
  type DocumentEngineCatalogue, type WizardFixKind,
} from '@/api/documentEngine';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

const KINDS: WizardFixKind[] = ['whitespace', 'date', 'number', 'yes_no', 'list'];

/**
 * FR-16 import wizard, inside the Document & template engine screen: pick a
 * register template and any .xlsx, analyse it (the server proposes the column
 * mapping, small fixes and list matches), edit the mapping, choose the fix
 * kinds, then download the cleaned file in the approved template's own form
 * and upload it through the normal guarded upload. Nothing is stored and no
 * batch is started here; the wizard switches live in Settings.
 */
export function DocumentEngineWizard({ catalogue }: { catalogue: DocumentEngineCatalogue }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const analyse = useWizardAnalyse();
  const file = useWizardFile();
  const templates = catalogue.templates.filter(
    (x) => x.template_kind === 'register' || (!x.template_kind && x.register_key));
  const [templateId, setTemplateId] = useState('');
  const [f, setF] = useState<File | null>(null);
  const [mapping, setMapping] = useState<Record<string, number | null>>({});
  const [off, setOff] = useState<WizardFixKind[]>([]);
  const r = analyse.data;
  const s = catalogue.settings;
  const nameOf = (x: { name_en: string; name_ar?: string | null }) =>
    (i18n.language === 'ar' && x.name_ar) || x.name_en;
  const run = (m?: Record<string, number | null>) => {
    if (f && templateId) analyse.mutate({ templateId, file: f, mapping: m });
  };
  const options = r
    ? r.source_headers.map((header, index) => ({ index, header })).filter((o) => o.header !== '')
    : [];
  const kinds = KINDS.filter((k) => r?.fixes.some((x) => x.kind === k));

  return (
    <section className="card mb-6 p-4" aria-labelledby="de-wizard" data-testid="document-engine-wizard">
      <h2 id="de-wizard" className="mb-2 text-lg font-bold">{t('documentEngine.wizard_title')}</h2>
      <p className="mb-3 text-sm text-mute">{t('documentEngine.wizard_note')}</p>
      <p className="mb-3 text-sm" data-testid="de-wizard-settings">
        {t('documentEngine.wizard_settings', {
          score: s.mapping_min_score_percent,
          state: s.mapping_wizard_enabled ? t('documentEngine.wizard_on') : t('documentEngine.wizard_off'),
        })}{' '}
        <Link className="font-semibold text-accent" to="/admin/settings/data/document-engine">
          {t('documentEngine.wizard_settings_link')}
        </Link>
      </p>
      {!s.mapping_wizard_enabled && (
        <p className="mb-3 text-sm text-lateInk" data-testid="de-wizard-disabled">{t('documentEngine.wizard_disabled')}</p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-sm">
          <span className="font-semibold">{t('documentEngine.wizard_template')}</span>
          <select className="input mt-1 block" data-testid="de-wizard-template" value={templateId}
            onChange={(e) => { setTemplateId(e.target.value); setMapping({}); analyse.reset(); }}>
            <option value="">{t('documentEngine.wizard_choose')}</option>
            {templates.map((x) => (
              <option key={x.template_id} value={x.template_id}>{nameOf(x)}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-semibold">{t('documentEngine.wizard_pick_file')}</span>
          <input type="file" accept=".xlsx" className="input mt-1 block" data-testid="de-wizard-file"
            onChange={(e) => { setF(e.target.files?.[0] ?? null); setMapping({}); analyse.reset(); }} />
        </label>
        <button type="button" className="btn btn-accent" data-testid="de-wizard-analyse"
          disabled={!f || !templateId || analyse.isPending || !s.mapping_wizard_enabled}
          onClick={() => run()}>
          {t('documentEngine.wizard_analyse')}
        </button>
      </div>
      {analyse.isError && (
        <p role="alert" className="mt-2 text-sm text-lateInk" data-testid="de-wizard-error">
          {errText(analyse.error, t)}
        </p>
      )}
      {r && (
        <div className="mt-4 space-y-4 text-sm" data-testid="de-wizard-result">
          <p>{t('documentEngine.wizard_rows_found', { n: r.rows, sheet: r.sheet, header: r.header_row })}</p>
          <div>
            <h3 className="mb-1 font-semibold">{t('documentEngine.wizard_map_title')}</h3>
            <ul className="space-y-1" data-testid="de-wizard-mapping">
              {r.mapping.map((m) => (
                <li key={m.code} className="flex flex-wrap items-center gap-2">
                  <span className="w-48 font-semibold">{m.header}</span>
                  <select className="input" aria-label={m.header} data-testid={`de-wizard-map-${m.code}`}
                    value={m.source ?? ''}
                    onChange={(e) => {
                      const next = { ...mapping, [m.code]: e.target.value === '' ? null : Number(e.target.value) };
                      setMapping(next);
                      run(next);
                    }}>
                    <option value="">{t('documentEngine.wizard_not_mapped')}</option>
                    {options.map((o) => <option key={o.index} value={o.index}>{o.header}</option>)}
                  </select>
                  {m.how && (
                    <span className="text-mute">
                      {t(`documentEngine.wizard_how_${m.how}`)} · {Math.round(m.score * 100)}%
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
          {r.unmapped_source.length > 0 && (
            <p data-testid="de-wizard-unused">
              <span className="font-semibold">{t('documentEngine.wizard_unused_title')}: </span>
              {r.unmapped_source.map((u) => u.header).join(', ')}
            </p>
          )}
          {r.fixes.length > 0 && (
            <div>
              <h3 className="mb-1 font-semibold">{t('documentEngine.wizard_fixes_title')}</h3>
              <ul className="space-y-1" data-testid="de-wizard-fixes">
                {r.fixes.map((x) => (
                  <li key={x.kind}>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" data-testid={`de-wizard-fix-${x.kind}`}
                        checked={!off.includes(x.kind)}
                        onChange={(e) => setOff(e.target.checked ? off.filter((k) => k !== x.kind) : [...off, x.kind])} />
                      <span className="font-semibold">{t(`documentEngine.wizard_fix_${x.kind}`)}</span>
                      <span className="text-mute">{t('documentEngine.wizard_fix_count', { n: x.count })}</span>
                    </label>
                    <span className="ms-6 text-xs text-mute">
                      {x.examples.slice(0, 3).map((e) => `${e.before} → ${e.after}`).join('; ')}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.unmatched_values.length > 0 && (
            <div>
              <h3 className="mb-1 font-semibold">{t('documentEngine.wizard_unmatched_title')}</h3>
              <ul className="list-disc ps-5" data-testid="de-wizard-unmatched">
                {r.unmatched_values.map((u) => (
                  <li key={`${u.column}:${u.value}`}>
                    {t('documentEngine.wizard_unmatched_hint', {
                      value: u.value, n: u.count,
                      close: u.suggestions.map((x) => x.option).join(', ') || t('documentEngine.wizard_no_match'),
                    })}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-accent" data-testid="de-wizard-download"
              disabled={file.isPending || !f}
              onClick={() => f && file.mutate(
                { templateId, file: f, mapping, fixKinds: kinds.filter((k) => !off.includes(k)) },
                {
                  onSuccess: (n) => toast(t('grid.downloaded', { name: n })),
                  onError: () => toast(t('documentEngine.wizard_download_failed'), 'err'),
                })}>
              {t('documentEngine.wizard_download')}
            </button>
            <span className="text-mute">{t('documentEngine.wizard_then_upload')}</span>
            <Link className="font-semibold text-accent" to="/templates">
              {t('documentEngine.upload_preview_approve')}
            </Link>
          </div>
          {file.isError && (
            <p role="alert" className="text-lateInk" data-testid="de-wizard-file-error">{errText(file.error, t)}</p>
          )}
        </div>
      )}
    </section>
  );
}
