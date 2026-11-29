import { useTranslation } from "react-i18next";
import { useIndexTexts } from "@/api/dashboardSettings";
import { indexBand, indexExplain, indexLabel, type IndexKind, type IndexTexts } from "@/lib/indexReading";

/**
 * A value of the SPI or the CPI with its plain label (ahead of plan, on plan, behind plan / under budget, on budget, over budget) and its one-line explanation.
 * The value alone is never drawn: with no value it says "not available" and why.
 */
export function IndexReading({
  kind,
  value,
  tone,
  testid,
  overrides,
  className = "",
  digits = 2,
  compact = false,
}: {
  kind: IndexKind;
  value: number | string | null | undefined;
  tone?: string;
  testid: string;
  overrides?: IndexTexts;
  className?: string;
  /** decimals of the value (the S-curve card has always shown three) */
  digits?: number;
  /** table cell: the value and the label on one line, the explanation as a hover hint (a table shows it once under the table) */
  compact?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const st = useIndexTexts().data;
  const typed = overrides ?? (st ? (i18n.language?.startsWith("ar") ? st.texts_ar : st.texts_en) : undefined);
  const n = value === null || value === undefined || value === "" ? null : Number(value);
  const band = indexBand(n, st ? { lower: st.lower, upper: st.upper } : undefined);
  const explain = indexExplain(kind, t, typed);
  if (compact)
    return (
      <span className={`tnum ${className}`} data-testid={testid} title={explain} data-band={band ?? "na"}>
        {n === null ? "—" : (
          <>
            <b data-testid={`${testid}-value`}>{n.toFixed(digits)}</b>
            <span className="ms-1 text-xs" data-testid={`${testid}-label`}>· {indexLabel(kind, band ?? "on", t, typed)}</span>
          </>
        )}
      </span>
    );
  return (
    <span className={`inline-flex flex-col gap-0.5 ${className}`} data-testid={testid}>
      <span className={`chip border border-line ${tone ?? ""}`} title={explain} data-band={band ?? "na"}>
        {t(`dash.index.${kind}.name`)}:{" "}
        {n === null ? (
          <b className="ms-1">{t("dash.index.na")}</b>
        ) : (
          <>
            <b className="ms-1 tnum" data-testid={`${testid}-value`}>{Number.isInteger(n) ? n : n.toFixed(digits)}</b>
            <span className="ms-1" data-testid={`${testid}-label`}>
              · {indexLabel(kind, band ?? "on", t, typed)}
            </span>
          </>
        )}
      </span>
      <span className="text-xs text-mute" data-testid={`${testid}-explain`}>
        {n === null ? t(`dash.index.${kind}.unavailable`) : explain}
      </span>
    </span>
  );
}
