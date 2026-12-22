import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { PmoWhereUsed } from "./SettingImpact";

/**
 * Settings, PMO, Overview (contract 0.15.9643, item 1y): one landing page that links the seven scattered settings
 * pages the PMO work touches, and the PMO sections below. No code is moved.
 */
const SCATTERED = [
  { to: "/admin/settings/screens/goals", key: "screens_goals" },
  { to: "/admin/settings/alerts/expiry", key: "alerts_expiry" },
  { to: "/admin/settings/alerts/rules", key: "alerts_rules" },
  { to: "/admin/settings/screens/dashboard", key: "screens_dashboard" },
  { to: "/admin/settings/data/export", key: "data_export" },
  { to: "/admin/settings/alerts/automation", key: "alerts_automation" },
  { to: "/admin/settings/screens/capacity", key: "screens_capacity" },
] as const;

const SECTIONS = [
  { to: "/admin/settings/pmo/export", key: "export" },
  { to: "/admin/settings/pmo/allocation", key: "allocation" },
  { to: "/admin/settings/pmo/reports", key: "reports" },
  { to: "/admin/settings/pmo/advanced", key: "advanced" },
] as const;

export function PmoSettings() {
  const { t } = useTranslation();
  return (
    <section className="card space-y-4 p-4" data-testid="page-pmo-settings">
      <h2 className="font-bold">{t("pmo.settings_title")}</h2>
      <p className="text-sm text-mute">{t("pmo.settings_note")}</p>
      <h3 className="font-semibold">{t("pmo.settings_scattered_title")}</h3>
      <ul className="space-y-1 text-sm">
        {SCATTERED.map((l) => (
          <li key={l.key}>
            <Link className="text-accent hover:underline" to={l.to} data-testid={`pmo-settings-link-${l.key}`}>
              {t(`pmo.settings_link_${l.key}`)}
            </Link>
          </li>
        ))}
      </ul>
      <h3 className="font-semibold">{t("pmo.settings_sections_title")}</h3>
      <ul className="space-y-1 text-sm">
        {SECTIONS.map((l) => (
          <li key={l.key}>
            <Link className="text-accent hover:underline" to={l.to} data-testid={`pmo-settings-link-pmo-${l.key}`}>
              {t(`settings.section_pmo_${l.key}`)}
            </Link>
          </li>
        ))}
      </ul>
      {/* C2-7: where each PMO setting is used - the projects it affects and the gates it feeds. */}
      <PmoWhereUsed settingKey="pmo.type" />
      <PmoWhereUsed settingKey="pmo.evm.warning_threshold" />
      <PmoWhereUsed settingKey="pmo.evm.critical_threshold" />
      <PmoWhereUsed settingKey="pmo.gate_policy" />
      <p className="text-sm">
        <Link className="text-accent hover:underline" to="/pmo" data-testid="pmo-settings-link-pmo">
          {t("pmo.link_pmo")}
        </Link>
      </p>
    </section>
  );
}
