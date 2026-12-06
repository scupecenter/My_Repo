import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useFinanceBudget } from "@/api/financeHub";
import { Card } from "./dashboardBits";
import { IndexReading } from "./dashboardIndexReading";

const amount = (n: number, lang: string): string =>
  new Intl.NumberFormat(lang === "ar" ? "ar-LY-u-nu-latn" : "en-US", { maximumFractionDigits: 0 }).format(n);

/**
 * The CPI card (budget topic): the earned value divided by the actual cost of the site lines of the Finance hub budget report (`GET /finance-hub/budget`,
 * the budget service of the budget PRs; no second calculation). Same reader rule as that report: it follows the caller's rights on the Invoices register, and
 * with no budget lines or no right the card renders nothing. The value always comes with its label and explanation (`IndexReading`). Lists the five site lines
 * with the lowest CPI, each opening the Finance hub.
 */
export function CpiCard() {
  const { t, i18n } = useTranslation();
  const q = useFinanceBudget();
  const r = q.data;
  if (!r || !r.available) return null;
  const sites = r.lines.filter((l) => l.scope === "site");
  if (sites.length === 0) return null;
  const withCost = sites.filter((l) => l.ev != null && l.actual > 0);
  const ev = withCost.reduce((s, l) => s + (l.ev ?? 0), 0);
  const cost = withCost.reduce((s, l) => s + l.actual, 0);
  const cpi = cost > 0 ? ev / cost : null;
  const worst = withCost
    .filter((l) => l.cpi != null)
    .sort((a, b) => (a.cpi ?? 0) - (b.cpi ?? 0))
    .slice(0, 5);
  const tot = r.totals?.site;
  return (
    <Card title={t("dash.cpi.title")} testid="dash-cpi" className="print:break-inside-avoid">
      <p className="mb-3 text-sm text-mute">{t("dash.cpi.hint")}</p>
      <IndexReading kind="cpi" value={cpi} testid="dash-cpi-reading" />
      {tot && (
        <p className="mt-3 flex flex-wrap gap-2 text-sm" data-testid="dash-cpi-totals">
          <span className="chip border border-line">{t("fhub.budget_planned")} <b className="ms-1 tnum">{amount(tot.planned, i18n.language)}</b></span>
          <span className="chip border border-line">{t("fhub.budget_actual")} <b className="ms-1 tnum">{amount(tot.actual, i18n.language)}</b></span>
          <span className="chip border border-line">{t("fhub.budget_paid")} <b className="ms-1 tnum">{amount(tot.paid, i18n.language)}</b></span>
          <span className="text-xs text-mute self-center">{r.currency}</span>
        </p>
      )}
      {worst.length > 0 && (
        <ul className="mt-3 divide-y divide-line text-sm" data-testid="dash-cpi-worst">
          {worst.map((l) => (
            <li key={l.ref} className="flex items-center justify-between gap-2 py-1">
              <Link className="link" to="/finance-hub" title={t("dash.cpi.open")}>{l.label}</Link>
              <IndexReading kind="cpi" value={l.cpi} compact testid={`dash-cpi-line-${l.ref}`} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
