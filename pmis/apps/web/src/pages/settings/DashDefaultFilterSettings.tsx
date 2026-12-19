import { Button } from '@/components/ui';
import { DASH_DEFAULT_FILTER_SEED } from '@/api/dashDefaultFilter';
import { DashSwitchSettings } from './DashSwitchSettings';

/**
 * Settings > Screens > Dashboard, card (DB-P9, migration 1073): a default filter per user on the dashboard. Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section dash_default_filter). Display only.
 */
export function DashDefaultFilterSettings() {
  return (
    <DashSwitchSettings
      prefix="ddf"
      section="dash_default_filter"
      seed={DASH_DEFAULT_FILTER_SEED}
      fields={[{ key: 'enabled', testidSuffix: 'enabled' }, { key: 'banner', testidSuffix: 'banner' }]}
    />
          <Button type="button" className="btn-accent" data-testid="ddf-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</Button>
          <Button type="button" data-testid="ddf-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</Button>
  );
}
