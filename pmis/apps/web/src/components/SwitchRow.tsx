import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingRow } from './ChangedBadge';
import { Toggle } from './ui/Toggle';

/**
 * One on/off setting as the redesign shows it: the label, the shared switch, and (when the default is known) the yellow "changed" badge with a per-row
 * "Reset to default" that shows the default. Without `def` it is the label and the switch only. The caller owns the value and the save flow.
 */
export function SwitchRow({ label, hint, checked, def, onChange, disabled, lockedReason, testid }: {
  label: ReactNode; hint?: string; checked: boolean; def?: boolean; onChange: (v: boolean) => void; disabled?: boolean; lockedReason?: string; testid?: string;
}) {
  const { t } = useTranslation();
  const name = typeof label === 'string' ? label : undefined;
  const sw = <Toggle checked={checked} onChange={onChange} ariaLabel={name} disabled={disabled} lockedReason={lockedReason} testid={testid} />;
  if (def === undefined) {
    return (
      <div className="flex items-center justify-between gap-2 py-1.5" data-testid={testid ? `${testid}-row` : undefined}>
        <div className="min-w-0 text-sm"><span className="font-semibold">{label}</span>{hint && <p className="text-xs text-mute">{hint}</p>}</div>
        {sw}
      </div>
    );
  }
  return (
    <SettingRow label={name ?? ''} hint={hint} value={checked} def={def} format={(v) => t(v ? 'common.yes' : 'common.no')} onReset={() => onChange(def)} testid={testid ? `${testid}-row` : undefined}>
      {sw}
    </SettingRow>
  );
}
