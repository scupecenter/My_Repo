import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useAlertsStrip } from "@/api/dashboard";

/** FINAL-D3: one strip for what the system already watches (expiries, failed jobs, link health). Hidden while loading or on error. */
export function DashboardAlertsStrip() {
  const { t, i18n } = useTranslation();
  const q = useAlertsStrip();
  const d = q.data;
  if (!d) return null;
  const ar = (i18n.language ?? "").startsWith("ar");
  const items: { key: string; tone: string; to: string; text: string; hint: string }[] = [];
  for (const e of d.expiries) {
    const nm = (ar && e.name_ar) || e.name_en;
    const parts = [
      e.expired > 0 ? t("dash.alerts_strip.expired", { count: e.expired }) : "",
      e.soon > 0 ? t("dash.alerts_strip.soon", { count: e.soon, days: e.lead_days }) : "",
    ].filter(Boolean);
    items.push({ key: `exp-${e.register_key}`, tone: e.expired > 0 ? "bg-lateBg text-lateInk" : "bg-waitBg text-waitInk", to: `/registers/${e.register_key}`, text: `${nm}: ${parts.join(", ")}`, hint: t("dash.alerts_strip.open_expiry") });
  }
  if (d.team_certs && (d.team_certs.expired > 0 || d.team_certs.soon > 0)) {
    const c = d.team_certs;
    const parts = [
      c.expired > 0 ? t("dash.alerts_strip.expired", { count: c.expired }) : "",
      c.soon > 0 ? t("dash.alerts_strip.soon", { count: c.soon, days: c.lead_days }) : "",
    ].filter(Boolean);
    items.push({ key: "team-certs", tone: c.expired > 0 ? "bg-lateBg text-lateInk" : "bg-waitBg text-waitInk", to: "/registers/contractors", text: `${t("dash.alerts_strip.team_certs")}: ${parts.join(", ")}`, hint: t("dash.alerts_strip.open_team_certs") });
  }
  if (d.warranty_pac && (d.warranty_pac.expired > 0 || d.warranty_pac.soon > 0)) {
    const c = d.warranty_pac;
    const parts = [
      c.expired > 0 ? t("dash.alerts_strip.expired", { count: c.expired }) : "",
      c.soon > 0 ? t("dash.alerts_strip.soon", { count: c.soon, days: c.lead_days }) : "",
    ].filter(Boolean);
    items.push({ key: "warranty-pac", tone: c.expired > 0 ? "bg-lateBg text-lateInk" : "bg-waitBg text-waitInk", to: "/registers/warranty_dlp", text: `${t("dash.alerts_strip.warranty_pac")}: ${parts.join(", ")}`, hint: t("dash.alerts_strip.open_warranty_pac") });
  }
  if (d.failed_jobs && d.failed_jobs.count > 0)
    items.push({ key: "jobs", tone: "bg-lateBg text-lateInk", to: "/admin/logs/job-runs", text: t("dash.alerts_strip.jobs", { count: d.failed_jobs.count }), hint: t("dash.alerts_strip.open_jobs") });
  if (d.link_health && d.link_health.links > 0)
    items.push({ key: "links", tone: "bg-waitBg text-waitInk", to: "/settings/alerts/rules", text: t("dash.alerts_strip.links", { links: d.link_health.links, rows: d.link_health.orphan_rows }), hint: t("dash.alerts_strip.open_links") });
  return (
    <section className="card flex flex-wrap items-center gap-2 p-3" data-testid="dash-alerts-strip" aria-label={t("dash.alerts_strip.title")} title={t("dash.alerts_strip.hint")}>
      <h2 className="text-sm font-semibold">{t("dash.alerts_strip.title")}</h2>
      {items.length === 0 ? (
        <span className="text-sm text-mute" data-testid="dash-alerts-none">{t("dash.alerts_strip.none")}</span>
      ) : (
        items.map((i) => (
          <Link key={i.key} to={i.to} title={i.hint} className={`chip ${i.tone}`} data-testid={`dash-alert-${i.key}`}>{i.text}</Link>
        ))
      )}
      <span className="ms-auto text-xs print:hidden"><Link to="/settings/alerts/rules" title={t("dash.alerts_strip.settings")}>{t("dash.alerts_strip.settings")}</Link></span>
    </section>
  );
}
