import { ArrowLeft, ArrowRight, Columns2, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import { moveRow, setSection, toggleWidth, type CardRow } from "./dashboardLayout";

/**
 * The one card-row width/section controls (jscpd wave 3): the
 * left/right arrows of a half card, the width toggle and the section
 * heading input, with the caller's testid builder and row setter.
 * Testids and i18n keys are exactly what both screens used inline.
 */
export function CardRowControls({
  row,
  rows,
  index,
  label,
  testid,
  set,
}: {
  row: CardRow;
  rows: CardRow[];
  index: number;
  label: string;
  testid: (kind: string) => string;
  set: (next: CardRow[]) => void;
}) {
  const { t } = useTranslation();
  const r = row;
  const i = index;
  return (
    <>
      {r.half && (
        <>
          <button type="button" className="btn btn-ghost p-1" disabled={i === 0} title={t("dashWidgets.left_hint")} aria-label={t("dashWidgets.left", { name: label })} data-testid={testid("left")} onClick={() => set(moveRow(rows, i, -1))}>
            <ArrowLeft size={14} className="rtl:hidden" />
            <ArrowRight size={14} className="hidden rtl:block" />
          </button>
          <button type="button" className="btn btn-ghost p-1" disabled={i === rows.length - 1} title={t("dashWidgets.right_hint")} aria-label={t("dashWidgets.right", { name: label })} data-testid={testid("right")} onClick={() => set(moveRow(rows, i, 1))}>
            <ArrowRight size={14} className="rtl:hidden" />
            <ArrowLeft size={14} className="hidden rtl:block" />
          </button>
        </>
      )}
      <button type="button" className="btn btn-ghost p-1" aria-pressed={!!r.half} title={r.half ? t("dashWidgets.width_full_hint") : t("dashWidgets.width_half_hint")} aria-label={t("dashWidgets.width", { name: label })} data-testid={testid("width")} onClick={() => set(toggleWidth(rows, r.code))}>
        {r.half ? <Columns2 size={14} /> : <Square size={14} />}
      </button>
      <input
        type="text"
        className="input w-40"
        maxLength={60}
        value={r.section ?? ""}
        placeholder={t("dashWidgets.section_placeholder")}
        title={t("dashWidgets.section_hint")}
        aria-label={t("dashWidgets.section", { name: label })}
        data-testid={testid("section")}
        onChange={(e) => set(setSection(rows, r.code, e.target.value))}
      />
    </>
  );
}
