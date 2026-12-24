import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useRegions } from '@/api/sites';
import { useUiFeatures } from '@/api/uiFeatures';
import { PmoWbsPanel } from '@/components/PmoWbsPanel';
import { PageHeader } from '@/components/PageHeader';
import { Select } from '@/components/ui/Select';

/**
 * Dedicated WBS page (/pmo-wbs): the hierarchical work breakdown of one site with dependencies,
 * critical path, what-if simulation and resource-levelling preview (the PmoWbsPanel body), plus
 * direct links to the workflow editor, the task lists and the WBS settings. Off by default: while
 * the WBS switch is off the page explains where an admin turns it on instead of rendering empty.
 */
export function PmoWbsPage() {
  const { t, i18n } = useTranslation();
  const regions = useRegions();
  const [region, setRegion] = useState('');
  const enabled = useUiFeatures().pmo_wbs?.enabled === true;
  return (
    <div className="space-y-3" data-testid="page-pmo-wbs">
      <PageHeader title={t('pmoWbsPage.title')} />
      <p className="text-sm text-mute">{t('pmoWbsPage.note')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Select className="input w-auto" aria-label={t('sites.all_regions')} data-testid="pmo-wbs-region" value={region} onChange={(e) => setRegion(e.target.value)}>
          <option value="">{t('sites.all_regions')}</option>
          {(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{(i18n.language === 'ar' && r.name_ar) || r.name_en}</option>)}
        </Select>
        <Link className="btn px-2 py-1 text-xs" to="/pmo-wbs/complete" data-testid="pmo-wbs-complete-link">WBS / workflow / launch planning</Link>
        <Link className="btn px-2 py-1 text-xs" to="/admin/settings/workflow/editor" data-testid="pmo-wbs-workflow-link">{t('pmoWbsPage.workflow_link')}</Link>
        <Link className="btn px-2 py-1 text-xs" to="/workload" data-testid="pmo-wbs-tasks-link">{t('pmoWbsPage.tasks_link')}</Link>
        <Link className="btn px-2 py-1 text-xs" to="/admin/settings/screens/wbs" data-testid="pmo-wbs-settings-link">{t('pmoWbsPage.settings_link')}</Link>
      </div>
      {enabled ? <PmoWbsPanel region={region} /> : (
        <section className="card space-y-2 p-4" data-testid="pmo-wbs-off">
          <h2 className="font-bold">{t('pmoWbsPage.off_title')}</h2>
          <p className="text-sm text-mute">{t('pmoWbsPage.off_note')}</p>
        </section>
      )}
    </div>
  );
}
