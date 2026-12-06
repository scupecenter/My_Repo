import { useTranslation } from 'react-i18next';
import { Chooser, type ChooserOption } from './Chooser';

/**
 * A single-choice field for a data-driven list, drawn by the one Chooser (E3 rollout): same shape of props as a select element
 * (value, onChange with the id, options) so a screen swaps a `Select` for it without changing what it saves.
 * Fixed short lists (a handful of known values) keep the plain `Select`.
 */
export function ChooserSelect({ testid, label, value, onChange, options, placeholder, noneLabel, width, disabled, tip, inputId, invalid, describedBy }: {
  testid: string; label: string; value: string; onChange: (v: string) => void;
  options: ChooserOption[]; placeholder: string; /** Drawn as the first option (empty id) when a "none" choice is allowed. */ noneLabel?: string; width?: string;
  /** A locked choice (for example the kind of a saved rule). */ disabled?: boolean;
  /** Tooltip on the input (a locked choice carries the reason here). */ tip?: string;
  /** Field-level validation wiring, passed to the input untouched (keeps a converted select's error announcement). */
  inputId?: string; invalid?: boolean; describedBy?: string;
}) {
  const { t } = useTranslation();
  const opts: ChooserOption[] = noneLabel !== undefined ? [{ id: '', label: noneLabel }, ...options] : options;
  const cur = opts.find((o) => o.id === value);
  return (
    <Chooser
      testid={testid} label={label} placeholder={cur ? cur.label : placeholder} emptyText={t('picker.none')} disabled={disabled} tip={tip}
      inputId={inputId} invalid={invalid} describedBy={describedBy}
      options={opts} selected={cur ? [cur] : []} onPick={(o) => onChange(o.id)}
      rootTestId={`${testid}-field`} width={width} optionTestId={(o) => `${testid}-opt-${o.id}`}
    />
  );
}
