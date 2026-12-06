import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Chooser, type ChooserOption } from './Chooser';

/**
 * SL-11: the single-choice drop-in for a native `<select>` (a value, a list, one change callback). A thin caller of Chooser, so every screen gets type-ahead, recents
 * and the keyboard from one place. It only reports the chosen value; what a choice does stays with the caller.
 */
export interface ChooserSelectProps {
  testid: string;
  label: string;
  value: string;
  options: { value: string; label: string; hint?: string; disabled?: boolean; group?: string }[];
  onChange: (value: string) => void;
  placeholder?: string;
  width?: string;
  disabled?: boolean;
  recentsKey?: string;
}

export function ChooserSelect(p: ChooserSelectProps) {
  const { t } = useTranslation();
  const opts = useMemo<ChooserOption[]>(() => p.options.map((o) => ({ id: o.value, label: o.label, hint: o.hint, disabled: o.disabled, group: o.group })), [p.options]);
  const selected = useMemo(() => opts.filter((o) => o.id === p.value), [opts, p.value]);
  if (p.disabled) return <input className="input w-full" disabled aria-label={p.label} data-testid={p.testid} value={selected[0]?.label ?? ''} readOnly />;
  return (
    <Chooser testid={p.testid} label={p.label} placeholder={p.placeholder ?? t('ui.choose')} emptyText={t('ui.no_match')} options={opts} selected={selected} width={p.width}
      recentsKey={p.recentsKey} onPick={(o) => p.onChange(o.id)} />
  );
}
