import { DASH_NUMBER_FORMAT_SEED } from '@/api/dashNumberFormat';
import { DashSwitchSettings } from './DashSwitchSettings';

/**
 * Settings > Screens > Dashboard, card (DB-P12, migration 1071): the one number format of the dashboard (thousands separator, digit style). Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section dash_number_format). Display only.
 */
export function DashNumberFormatSettings() {
  return (
    <DashSwitchSettings
      prefix="dnf"
      section="dash_number_format"
      seed={DASH_NUMBER_FORMAT_SEED}
      fields={[{ key: 'grouping', testidSuffix: 'grouping' }, { key: 'arabic_digits', testidSuffix: 'arabic-digits' }]}
    />
  );
}
