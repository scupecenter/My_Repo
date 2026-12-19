import { Button } from '@/components/ui';
import { DASH_EMPTY_STATE_SEED } from '@/api/dashEmptyState';
import { DashSwitchSettings } from './DashSwitchSettings';

/**
 * Settings > Screens > Dashboard, card (DB-P13, migration 1072): how the dashboard shows a figure that is not available and an empty result. Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section dash_empty_state). Display only.
 */
export function DashEmptyStateSettings() {
  return (
    <DashSwitchSettings
      prefix="des"
      section="dash_empty_state"
      seed={DASH_EMPTY_STATE_SEED}
      fields={[{ key: 'na_label', testidSuffix: 'na-label' }, { key: 'empty_actions', testidSuffix: 'empty-actions' }]}
    />
          <Button type="button" className="btn-accent" data-testid="des-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</Button>
          <Button type="button" data-testid="des-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</Button>
  );
}
