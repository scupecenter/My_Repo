import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

interface RuleVersionRow {
  id: string;
  version: number;
  status: string;
  is_active?: boolean;
  effective: ReactNode;
  who: ReactNode;
  when: string;
  reason: ReactNode;
  applied?: ReactNode;
  rowTestid: string;
  viewTestid: string;
  onView: () => void;
}

/** The one rule-set versions table (jscpd wave 3) for the SLA and weight sets; testids and columns are the caller's. */
export function RuleVersionsTable({ prefix, columns, rows }: { prefix: string; columns: string[]; rows: RuleVersionRow[] }) {
  const { t } = useTranslation();
  return (
    <section className="card overflow-x-auto p-4" role="region" tabIndex={0} aria-label={t("rules.versions")}>
      <h2 className="mb-2 font-bold">{t("rules.versions")}</h2>
      <table className="w-full text-sm">
        <caption className="sr-only">{t('rules.versions')}</caption>
        <thead className="text-mute">
          <tr>
            {columns.map((k) => (
              <th key={k} className="p-2 text-start">
                {t(`slaSet.vcol_${k}`)}
              </th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody data-testid={`${prefix}-versions`}>
          {rows.map((s) => (
            <tr key={s.id} className="border-t border-line" data-testid={s.rowTestid}>
              <td className="p-2">
                v{s.version}{" "}
                <span className={`chip ms-1 ${s.status === "published" ? "bg-doneBg text-doneInk" : "bg-waitBg text-waitInk"}`}>
                  {t(`rules.status_${s.status}`)}
                </span>
                {s.is_active && (
                  <span className="chip ms-1 bg-doneBg text-doneInk">
                    {t("rules.current")}
                  </span>
                )}
              </td>
              <td className="mono p-2 text-xs">{s.effective}</td>
              <td className="p-2">{s.who}</td>
              <td className="mono p-2 text-xs">{s.when}</td>
              <td className="p-2 text-mute">{s.reason}</td>
              {s.applied !== undefined && <td className="p-2">{s.applied}</td>}
              <td className="p-2 text-end">
                <button type="button" className="btn" data-testid={s.viewTestid} onClick={s.onView}>
                  {t("slaSet.view")}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
