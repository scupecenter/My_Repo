import { useTranslation } from 'react-i18next';
import type { HistoricalWaiver } from '@/api/historicalWaiver';
import { PlainInput } from '@/components/fieldTypeLibrary';

export interface HistoricalChoice { on: boolean; reason: string }
export const NO_HISTORICAL: HistoricalChoice = { on: false, reason: '' };
/** The choice is complete when it is off, or on with a reason of at least 3 characters (the contract's minimum). */
export const historicalReady = (c: HistoricalChoice) => !c.on || c.reason.trim().length >= 3;

/**
 * The option "historical load: accept without documents" of a batch screen (Q462, contract 0.14.3). The parent shows it only to a System Admin while the waiver
 * is open (`useHistoricalOffer`); it asks for a reason, and the server asks for the step-up. Rows whose actual date is on or before the cutoff date skip the
 * mandatory-document check; every other check still runs, and each such task is flagged "Admin override".
 */
export function HistoricalLoadOption({ waiver, value, onChange, testid = 'hl' }: { waiver: HistoricalWaiver; value: HistoricalChoice; onChange: (c: HistoricalChoice) => void; testid?: string }) {
  const { t } = useTranslation();
  return (
    <fieldset className="space-y-2 rounded-md border border-line bg-waitBg p-3 text-sm" data-testid={`${testid}-option`}>
      <legend className="px-1 font-semibold text-waitInk">{t('hw.option_title')}</legend>
      <label aria-label={t('hw.option_label')} className="flex items-start gap-2">
        <input type="checkbox" data-testid={`${testid}-toggle`} checked={value.on} onChange={(e) => onChange({ ...value, on: e.target.checked })} />
      <label className="flex items-start gap-2">
        <PlainInput type="yes_no" code="field" value={(value.on) ? 'true' : ''} onChange={(nv) => onChange({ ...value, on: (nv === 'true') })} extra={{ testid: `${testid}-toggle` }} />
        <span>
          <span className="font-semibold">{t('hw.option_label')}</span>
          <span className="block text-mute" data-testid={`${testid}-hint`}>{t('hw.option_hint', { cutoff: waiver.cutoff_date ?? '' })}</span>
        </span>
      </label>
      {/* 0.15.4 (migration 0085): the historical option opens the workflow locks of the sites of the file first */}
      {value.on && <p className="text-xs text-waitInk" data-testid={`${testid}-locks-note`}>{t('locks.historical_note')}</p>}
      {value.on && (
        <div>
          <label htmlFor={`${testid}-reason`} className="font-semibold">{t('hw.option_reason')}</label>
          <PlainInput type="longtext" code="field" value={value.reason} onChange={(nv) => onChange({ ...value, reason: nv })} extra={{ id: `${testid}-reason`, testid: `${testid}-reason`, className: "input mt-1 min-h-16 w-full" }} />
          {value.reason.trim().length < 3 && <p className="mt-1 text-xs text-lateInk" data-testid={`${testid}-reason-needed`}>{t('common.reason_required')}</p>}
        </div>
      )}
    </fieldset>
  );
}
