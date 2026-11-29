import { useTranslation } from 'react-i18next';
import { DataHubTabs } from '@/components/DataHubTabs';
import { PageHeader } from '@/components/PageHeader';
import { TemplateMappingPanel } from './TemplateMapping';

/** The Column mapping tab of the Data hub: the same panel as Settings > Data > Mapping (one component, so the two never differ). */
export function DataHubMapping() {
  const { t } = useTranslation();
  return (
    <div data-testid="page-data-hub-mapping">
      <PageHeader title={t('dhub.title')} subtitle={t('dhub.subtitle')} settings="template_mapping" />
      <DataHubTabs />
      <TemplateMappingPanel />
    </div>
  );
}
