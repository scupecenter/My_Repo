import { RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Tip } from './Tip';

/**
 * Shared "changed from default" marker for one setting (review backlog N-052). Shows nothing while the value equals the default; otherwise a small chip and a
 * reset button that puts the default back into the page's edit state. The page's own Save (with reason, audit and rights) still decides; nothing is saved here.
 */
export function SettingMark({ value, def, onReset, disabled, testid }: { value: unknown; def: unknown; onReset: () => void; disabled?: boolean; testid: string }) {
  const { t } = useTranslation();
  if (JSON.stringify(value) === JSON.stringify(def)) return null;
  return (
    <span className="ms-2 inline-flex items-center gap-1 align-middle" data-testid={testid}>
      <span className="chip bg-accentSoft px-1.5 py-0 text-[10px] text-accentText">{t('setmark.changed')}</span>
      {!disabled && (
        <Tip text={t('setmark.reset_tip')}>
          <button type="button" className="btn px-1.5 py-0.5" data-testid={`${testid}-reset`} aria-label={t('setmark.reset')} onClick={onReset}><RotateCcw size={12} aria-hidden /></button>
        </Tip>
      )}
    </span>
  );
}
