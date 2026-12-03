import { useTranslation } from "react-i18next";
import { useInstallation } from "@/api/installation";
import { errText } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { fmtDateTime } from "@/lib/time";

/** "3 d 4 h 12 min" style uptime, from whole seconds. */
export function fmtUptime(sec: number, t: (k: string, o?: Record<string, unknown>) => string): string {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return [d ? t("installation.d", { n: d }) : "", h || d ? t("installation.h", { n: h }) : "", t("installation.m", { n: m })].filter(Boolean).join(" ");
}

/**
 * Settings > Data > Installation (SET-PROP-6, contract 0.15.2794). A read only card: what this installation is made of, for support and for a handover. The
 * application version and build, the runtime, the database version and time zone, and the migration level. Nothing here can be edited and no setting value,
 * path or secret is shown.
 */
export function InstallationPanel() {
  const { t, i18n } = useTranslation();
  const q = useInstallation();
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="inst-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="inst-loading" />;
  const d = q.data;
  const lang = i18n.language === "ar" ? "ar" : "en";
  const dash = t("installation.unknown");
  const rows: [string, string, string][] = [
    ["app-version", t("installation.app_version"), d.app.version],
    ["app-build", t("installation.app_build"), d.app.build ?? dash],
    ["node", t("installation.node"), d.runtime.node],
    ["env", t("installation.environment"), d.runtime.environment],
    ["started", t("installation.started"), fmtDateTime(d.runtime.started_at, lang)],
    ["uptime", t("installation.uptime"), fmtUptime(d.runtime.uptime_seconds, t)],
    ["db-version", t("installation.db_version"), d.database.version ?? dash],
    ["db-tz", t("installation.db_timezone"), d.database.timezone ?? dash],
    ["mig-count", t("installation.mig_count"), d.migrations.applied === null ? dash : String(d.migrations.applied)],
    ["mig-last", t("installation.mig_last"), d.migrations.last ?? dash],
    ["mig-first-at", t("installation.mig_first_at"), d.migrations.first_at ? fmtDateTime(d.migrations.first_at, lang) : dash],
    ["mig-last-at", t("installation.mig_last_at"), d.migrations.last_at ? fmtDateTime(d.migrations.last_at, lang) : dash],
  ];
  return (
    <section className="card space-y-3 p-4" data-testid="page-installation">
      <div><h2 className="font-bold">{t("installation.title")}</h2><p className="text-sm text-mute">{t("installation.note")}</p></div>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {rows.map(([k, label, value]) => (
          <div key={k} className="flex justify-between gap-3 border-b border-line py-1">
            <dt className="font-semibold">{label}</dt>
            <dd className="text-mute" dir="ltr" data-testid={`inst-${k}`}>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
