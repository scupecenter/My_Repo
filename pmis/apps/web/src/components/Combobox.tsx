import type { ReactNode } from 'react';
import { Chooser } from '@/components/ui/Chooser';

export type ComboOption = { id: string; label: string; hint?: string; icon?: ReactNode; badge?: ReactNode; disabled?: boolean; search?: string };

/**
 * The combobox of the Data hub: a single choice with type-ahead, full keyboard and ARIA. It is a thin caller of the one Chooser (components/ui/Chooser),
 * which also gives groups, recents and multiple choice to every other screen.
 */
export function Combobox({ testid, label, placeholder, value, options, onChange, emptyText, tip, width = 'w-full', autoFocus, disabled, invalid, inputId }: {
  testid: string; label: string; placeholder: string; value: string; options: ComboOption[]; onChange: (id: string) => void; emptyText: string; tip?: string; width?: string; autoFocus?: boolean; disabled?: boolean; invalid?: boolean; inputId?: string;
}) {
  const opts = options.map(({ icon, ...o }) => ({ ...o, lead: icon }));
  const current = opts.find((o) => o.id === value);
  return <Chooser testid={testid} label={label} placeholder={placeholder} emptyText={emptyText} options={opts} selected={current ? [current] : []} onPick={(o) => onChange(o.id)} tip={tip} width={width} autoFocus={autoFocus} disabled={disabled} invalid={invalid} inputId={inputId} />;
}
