import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useAttendanceDaily, useAttendanceRegister } from "@/api/attendance";
import { Card } from "./dashboardBits";

/**
 * M4 link point: today's attendance on the dashboard. It reads the daily report the caller is already allowed to read (admin.settings, or attendance.read
 * for the regions of the grant), so it never widens what a person sees. A caller without the grant, or while attendance is off, sees no card content.
 */
export function AttendanceCard() {
  const { t } = useTranslation();
  const [day] = useState(() => new Date().toISOString().slice(0, 10));
  const q = useAttendanceDaily(day);
  const register = useAttendanceRegister("pmo", undefined, day, day);
  if (!q.data) return null;
  const rows = q.data.rows;
  const onSite = rows.filter((r) => r.in_on_site).length;
  const open = rows.filter((r) => r.open).length;
  const pending = rows.filter((r) => r.approval === "pending").length;
  const rate = rows.length === 0 ? "–" : `${Math.round((onSite / rows.length) * 100)}%`;
  return (
    <Card title={t("dash.att.title")} testid="dash-attendance" className="print:break-inside-avoid">
      <p className="mb-3 text-sm text-mute">{t("dash.att.hint")}</p>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[["punched", String(rows.length)], ["rate", rate], ["open", String(open)], ["pending", String(pending)]].map(([k, v]) => (
          <div key={k} data-testid={`dash-att-${k}`}><dt className="text-xs text-mute">{t(`dash.att.${k}`)}</dt><dd className="text-2xl font-bold">{v}</dd></div>
        ))}
      </dl>
      {register.data && (
        <p className="mt-3 text-sm text-mute" data-testid="dash-att-register">
          {t("att.register_pmo")}: {t("att.register_entries", { n: register.data.totals.entries })} · {t("att.register_linked", { n: register.data.totals.linked })}
        </p>
      )}
      <Link className="mt-3 inline-block text-sm underline" to="/admin/settings/screens/attendance">{t("dash.att.open_link")}</Link>
    </Card>
  );
}
