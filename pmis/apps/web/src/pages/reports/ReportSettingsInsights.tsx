import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { REPORT_SETTING_KEYS, useReportHeaderPreview, useReportImpactPreview, useReportWhereUsed } from '@/api/reportSettings';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { QueryFallback } from '@/components/States';
import { Select } from '@/components/ui/Select';
/**
 * C1-10 (migration 10301): the report settings insight screen. Three read-only tools, all before saving:
 * where-used for one report setting (with deep links, and uses the reader may not see hidden), the impact
 * preview of a proposed value (high-impact changes are marked and need an explicit confirmation), and the
 * header/logo preview (the A4 header as the export prints it, with the workspace logo from Identity).
 */
export function ReportSettingsInsightsPage() {
  const { t } = useTranslation();
  const [key, setKey] = useState<string>(REPORT_SETTING_KEYS[2]);
  const [proposed, setProposed] = useState('');
  const [headerEn, setHeaderEn] = useState('');
  const [headerAr, setHeaderAr] = useState('');
  const [mailLanguage, setMailLanguage] = useState<'ar' | 'en'>('ar');
  const [format, setFormat] = useState<'xlsx' | 'pdf'>('xlsx');
  const [err, setErr] = useState<string | null>(null);

  useUnsavedGuard({ scope: 'pages', dirty: proposed.trim() !== '' || headerEn !== '' || headerAr !== '', label: t('reports.insights_title') });
  const whereUsed = useReportWhereUsed(key);
  const impact = useReportImpactPreview();
  const header = useReportHeaderPreview();

  const parseProposed = (): unknown => {
    const trimmed = proposed.trim();
    try { return JSON.parse(trimmed); } catch { return trimmed; }
  };

  const runImpact = () => {
    setErr(null);
    impact.mutate({ key, proposed: parseProposed() }, { onError: (e) => setErr(errText(e, t)) });
  };

  const runHeader = () => {
    setErr(null);
    header.mutate({ header_text_en: headerEn, header_text_ar: headerAr, mail_language: mailLanguage, format }, { onError: (e) => setErr(errText(e, t)) });
  };

  return (
    <div data-testid="page-report-settings-insights">
      <PageHeader title={t('reports.insights_title')} subtitle={t('reports.insights_subtitle')} />
      <section aria-label={t('reports.where_used_title')}>
        <h2>{t('reports.where_used_title')}</h2>
        <label>{t('reports.setting_key')}
          <Select data-testid="report-insights-key" value={key} onChange={(e) => { setKey(e.target.value); setProposed(''); impact.reset(); }}>
            {REPORT_SETTING_KEYS.map((k) => <option key={k} value={k}>{k}</option>)}
          </Select>
        </label>
        {!whereUsed.data ? <QueryFallback queries={[whereUsed]} testid="report-where-used-loading" /> : (
          <div>
            <p data-testid="report-where-used-total">{t('reports.where_used_total', { total: whereUsed.data.total, hidden: whereUsed.data.hidden })}</p>
            <ul>
              {whereUsed.data.uses.map((u, i) => (
                <li key={`${u.kind}-${i}`} data-testid={`report-where-used-${u.kind}-${i}`}>
                  {u.href ? <a href={u.href}>{u.label}</a> : u.label} — {u.detail}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      <section aria-label={t('reports.impact_title')}>
        <h2>{t('reports.impact_title')}</h2>
        <label>{t('reports.impact_proposed')}
          <input data-testid="report-impact-proposed" value={proposed} onChange={(e) => setProposed(e.target.value)} placeholder={t('reports.impact_proposed_hint')} />
        </label>
        <button data-testid="report-impact-run" onClick={runImpact} disabled={impact.isPending}>{t('reports.impact_run')}</button>
        {impact.data && (
          <div>
            <p data-testid="report-impact-confirm">{impact.data.requires_confirmation ? t('reports.impact_confirm_needed') : t('reports.impact_no_confirm')}</p>
            <ul>
              {impact.data.impacts.map((im, i) => (
                <li key={i} data-testid={`report-impact-${im.severity}-${i}`}><strong>{im.severity === 'high' ? t('reports.impact_high') : im.severity}</strong> {im.label} — {im.detail}</li>
              ))}
            </ul>
            <p>{impact.data.audit_note}</p>
          </div>
        )}
      </section>
      <section aria-label={t('reports.header_title')}>
        <h2>{t('reports.header_title')}</h2>
        <label>{t('reports.header_en')}
          <input data-testid="report-header-en" value={headerEn} onChange={(e) => setHeaderEn(e.target.value)} />
        </label>
        <label>{t('reports.header_ar')}
          <input data-testid="report-header-ar" value={headerAr} onChange={(e) => setHeaderAr(e.target.value)} dir="rtl" />
        </label>
        <label>{t('reports.header_language')}
          <Select data-testid="report-header-language" value={mailLanguage} onChange={(e) => setMailLanguage(e.target.value as 'ar' | 'en')}>
            <option value="ar">العربية</option>
            <option value="en">English</option>
          </Select>
        </label>
        <label>{t('reports.header_format')}
          <Select data-testid="report-header-format" value={format} onChange={(e) => setFormat(e.target.value as 'xlsx' | 'pdf')}>
            <option value="xlsx">xlsx</option>
            <option value="pdf">pdf</option>
          </Select>
        </label>
        <button data-testid="report-header-run" onClick={runHeader} disabled={header.isPending}>{t('reports.header_preview')}</button>
        {header.data && (
          <div>
            <iframe title={t('reports.header_title')} sandbox="" srcDoc={header.data.html} data-testid="report-header-html" className="h-64 w-full rounded-md border border-line bg-white" />
            <p>{header.data.logo.present ? t('reports.header_logo_present') : t('reports.header_logo_missing')}</p>
          </div>
        )}
      </section>
      {err && <p role="alert">{err}</p>}
    </div>
  );
}
