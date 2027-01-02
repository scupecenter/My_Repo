import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useImportWizardSettings, useWizardAnalyse, useWizardFile, type ImportWizardAnalysis } from '@/api/importWizard';
import { errText } from '@/components/FormDialog';

const KINDS = ['whitespace', 'date', 'number', 'yes_no', 'list'] as const;

/**
 * FR-16, step 1 for a register template: check a file before the upload. The server proposes the column mapping, small fixes and list matches (each a Settings switch, off by default)
 * and writes a cleaned file in the template layout. Nothing is stored; the person uploads the cleaned file with the normal upload, so every rule runs again on it.
 */
export function ImportWizardCheck({ templateId }: { templateId: string }) {
  const { t } = useTranslation();
  const settings = useImportWizardSettings();
  const analyse = useWizardAnalyse(), file = useWizardFile();
  const [f, setF] = useState<File | null>(null);
  const [mapping, setMapping] = useState<Record<string, number | null>>({});
  const [off, setOff] = useState<string[]>([]);
  const r: ImportWizardAnalysis | undefined = analyse.data;
  const anyOn = settings.auto_map || settings.cleanup || settings.match_lists;
  const run = (m?: Record<string, number | null>) => { if (f) analyse.mutate({ templateId, file: f, mapping: m }); };
  const used = r ? r.mapping.filter((m) => m.source !== null).map((m) => ({ index: m.source as number, header: m.source_header ?? '' })) : [];
  const options = r ? [...used, ...r.unmapped_source].sort((a, b) => a.index - b.index) : [];
  const kinds = KINDS.filter((k) => r?.fixes.some((x) => x.kind === k));
  return (
    <div className="space-y-2 rounded border border-line p-3" data-testid="wiz-check">
      <h3 className="font-bold">{t('wizard.panel_title')}</h3>
      <p className="text-sm text-mute">{t('wizard.panel_note')}</p>
      {!anyOn && <p className="text-sm text-mute" data-testid="wiz-switches-off">{t('wizard.switches_off')}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold">{t('wizard.pick_file')}
          <input type="file" accept=".xlsx" className="input mt-1 font-normal" data-testid="wiz-file" onChange={(e) => { setF(e.target.files?.[0] ?? null); setMapping({}); analyse.reset(); }} />
        </label>
        <button className="btn" data-testid="wiz-analyse" disabled={!f || analyse.isPending} onClick={() => run()}>{t('wizard.analyse')}</button>
      </div>
      {analyse.isError && <p role="alert" className="text-sm text-lateInk" data-testid="wiz-check-error">{errText(analyse.error, t)}</p>}
      {r && (
        <div className="space-y-3 text-sm" data-testid="wiz-result">
          <p>{t('wizard.rows_found', { n: r.rows, sheet: r.sheet })}</p>
          <div>
            <h4 className="font-semibold">{t('wizard.map_title')}</h4>
            <ul className="space-y-1" data-testid="wiz-mapping">
              {r.mapping.map((m) => (
                <li key={m.code} className="flex flex-wrap items-center gap-2">
                  <span className="w-48">{m.header}</span>
                  <select className="input" aria-label={m.header} data-testid={`wiz-map-${m.code}`} value={m.source ?? ''}
                    onChange={(e) => { const next = { ...mapping, [m.code]: e.target.value === '' ? null : Number(e.target.value) }; setMapping(next); run(next); }}>
                    <option value="">{t('wizard.not_mapped')}</option>
                    {options.map((o) => <option key={o.index} value={o.index}>{o.header}</option>)}
                  </select>
                </li>
              ))}
            </ul>
          </div>
          {r.unmapped_source.length > 0 && (
            <p data-testid="wiz-unused"><span className="font-semibold">{t('wizard.unused_title')}: </span>{r.unmapped_source.map((u) => u.header).join(', ')}</p>
          )}
          {r.fixes.length > 0 && (
            <div>
              <h4 className="font-semibold">{t('wizard.fixes_title')}</h4>
              <ul className="space-y-1" data-testid="wiz-fixes">
                {r.fixes.map((x) => (
                  <li key={x.kind}>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" data-testid={`wiz-fix-${x.kind}`} checked={!off.includes(x.kind)} onChange={(e) => setOff(e.target.checked ? off.filter((k) => k !== x.kind) : [...off, x.kind])} />
                      <span className="font-semibold">{t(`wizard.fix_${x.kind}`)}</span> <span className="text-mute">{t('wizard.fix_count', { n: x.count })}</span>
                    </label>
                    <span className="ms-6 text-xs text-mute">{x.examples.slice(0, 3).map((e) => `${e.before} → ${e.after}`).join('; ')}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.unmatched_values.length > 0 && (
            <div>
              <h4 className="font-semibold">{t('wizard.unmatched_title')}</h4>
              <ul className="list-disc ps-5" data-testid="wiz-unmatched">
                {r.unmatched_values.map((u) => (
                  <li key={`${u.column}:${u.value}`}>{t('wizard.unmatched_hint', { value: u.value, n: u.count, close: u.suggestions.map((s) => s.option).join(', ') || t('wizard.no_match') })}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn btn-primary" data-testid="wiz-download" disabled={file.isPending || !f}
              onClick={() => f && file.mutate({ templateId, file: f, mapping, fixKinds: kinds.filter((k) => !off.includes(k)) })}>{t('wizard.download')}</button>
            <span className="text-mute">{t('wizard.then_upload')}</span>
          </div>
          {file.isError && <p role="alert" className="text-lateInk" data-testid="wiz-file-error">{errText(file.error, t)}</p>}
        </div>
      )}
    </div>
  );
}
