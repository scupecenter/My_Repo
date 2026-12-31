import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  pickerOptions, usePmoPickers, type PickerOption, type PmoPickerKind,
} from "@/api/pmoFeatureBoards";

/** DOM-01: the one searchable PMO picker. Records come from GET /pmo/pickers
 * inside the caller's rights; labels follow the UI language (AR/EN). */
export function usePmoPickerOptions(kind: PmoPickerKind, q = ""): PickerOption[] {
  const { i18n } = useTranslation();
  const r = usePmoPickers([kind], q);
  return useMemo(() => pickerOptions(r.data?.[kind], i18n.language), [r.data, kind, i18n.language]);
}

export function PmoPicker({ kind, value, onChange, testId, className = "input mt-1 block w-full",
  disabled, ariaLabel }: {
  kind: PmoPickerKind;
  value: string;
  onChange: (v: string) => void;
  testId?: string;
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [seen, setSeen] = useState<PickerOption[]>([]);
  const options = usePmoPickerOptions(kind, q);
  const merged = useMemo(() => {
    const byId = new Map<string, PickerOption>();
    for (const o of [...seen, ...options]) byId.set(o.id, o);
    return [...byId.values()];
  }, [seen, options]);
  return (
    <span className="block">
      <input className="input mt-1 block w-full" type="search" value={q} disabled={disabled}
        aria-label={ariaLabel ?? t("picker.search")} placeholder={t("picker.search")}
        data-testid={testId ? `${testId}-search` : undefined}
        onChange={(e) => setQ(e.target.value)} />
      <select className={className} value={value} disabled={disabled} aria-label={ariaLabel}
        data-testid={testId}
        onChange={(e) => {
          const picked = merged.find((o) => o.id === e.target.value);
          if (picked) setSeen((s) => [...s.filter((o) => o.id !== picked.id), picked]);
          onChange(e.target.value);
        }}>
        <option value="" />
        {merged.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      {q.trim() && merged.length === 0 && <span className="text-sm text-mute">{t("picker.none")}</span>}
    </span>
  );
}

export function PmoMultiPicker({ kind, values, onChange, testId }: {
  kind: PmoPickerKind;
  values: string[];
  onChange: (v: string[]) => void;
  testId?: string;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const options = usePmoPickerOptions(kind, q);
  return (
    <span className="block">
      <input className="input mt-1 block w-full" type="search" value={q}
        aria-label={t("picker.search")} placeholder={t("picker.search")}
        data-testid={testId ? `${testId}-search` : undefined}
        onChange={(e) => setQ(e.target.value)} />
      <select multiple className="input block w-full" value={values} data-testid={testId}
        onChange={(e) => onChange([...e.target.selectedOptions].map((o) => o.value))}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </span>
  );
}
