import { RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Tip } from './Tip';

/** Yellow "changed" badge (same yellow as the status dot): shown on a row whose value differs from its default. Pulses once, still with reduced motion. */
export function ChangedBadge({ testid = 'changed-badge' }: { testid?: string }) {
  const { t } = useTranslation();
  return <span data-testid={testid} className="sui-pulse rounded-full border border-wait bg-waitBg px-2 py-0.5 text-xs font-semibold text-waitInk">{t('sui.changed')}</span>;
}

/** Per-row reset: "Reset to default", with the default value as small text beside it. */
export function ResetToDefault({ onReset, defaultLabel, testid = 'reset-default' }: { onReset: () => void; defaultLabel?: string; testid?: string }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-2">
      {defaultLabel !== undefined && <span className="text-xs text-mute" data-testid={`${testid}-value`}>{t('sui.default_is', { value: defaultLabel })}</span>}
      <Tip text={t('sui.reset_hint')}>
        <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={testid} onClick={onReset}><RotateCcw size={12} aria-hidden className="me-1 inline" />{t('sui.reset')}</button>
      </Tip>
    </span>
  );
}

/** A setting row: label, the changed badge and reset when `value` differs from `def`, then the control. Pure presentation; the caller owns the value. */
export function SettingRow<V>({ label, hint, value, def, format, onReset, children, testid }: {
  label: string; hint?: string; value: V; def: V; format?: (v: V) => string; onReset: () => void; children: React.ReactNode; testid?: string;
}) {
  const changed = JSON.stringify(value) !== JSON.stringify(def);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid={testid} data-changed={changed ? '1' : '0'}>
      <div className="min-w-0"><span className="text-sm font-semibold">{label}</span> {changed && <ChangedBadge />}{hint && <p className="text-xs text-mute">{hint}</p>}</div>
      <div className="flex items-center gap-3">{children}{changed && <ResetToDefault onReset={onReset} defaultLabel={format ? format(def) : String(def)} />}</div>
    </div>
  );
}
