import { useTranslation } from 'react-i18next';
import { Chooser, type ChooserOption } from './Chooser';

/**
 * A single-choice field for a data-driven list, drawn by the one Chooser (E3 rollout): same shape of props as a select element
 * (value, onChange with the id, options) so a screen swaps a `Select` for it without changing what it saves.
 * Fixed short lists (a handful of known values) keep the plain `Select`.
 */
export function ChooserSelect({ testid, label, value, onChange, options, placeholder, noneLabel, width, disabled, tip, invalid, inputId }: {
  testid: string; label: string; value: string; onChange: (v: string) => void;
  options: ChooserOption[]; placeholder: string; /** Drawn as the first option (empty id) when a "none" choice is allowed. */ noneLabel?: string; width?: string; disabled?: boolean; tip?: string; invalid?: boolean; inputId?: string;
}) {
  const { t } = useTranslation();
  const opts: ChooserOption[] = noneLabel !== undefined ? [{ id: '', label: noneLabel }, ...options] : options;
  const cur = opts.find((o) => o.id === value);
  return (
    <Chooser
      testid={testid} label={label} placeholder={cur ? cur.label : placeholder} emptyText={t('picker.none')}
      options={opts} selected={cur ? [cur] : []} onPick={(o) => onChange(o.id)}
      rootTestId={`${testid}-field`} width={width} disabled={disabled} invalid={invalid} inputId={inputId} tip={tip} optionTestId={(o) => `${testid}-opt-${o.id}`}
    />
  );
}
