import { useTranslation } from "react-i18next";
import { useResetCatalogue } from "@/api/settings";
import { errText } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { formatResetValue } from "./SettingsReset";

/**
 * The read-only defaults reference (C2-3): every resettable setting with the
 * value it ships with, live from the reset catalogue (`GET
 * /settings/reset-catalogue`). Nothing here can be changed: a setting is
 * changed on its own page. When GET /settings/defaults lands (S2-5) this page
 * reads from it instead; until then the reset catalogue is the live source,
 * so the reference never drifts from what a reset restores.
 */
export function SettingsDefaults() {
  const { t } = useTranslation();
  const q = useResetCatalogue();
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="settings-defaults-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="settings-defaults-loading" />;
  const sections = q.data.sections;
  return (
    <div data-testid="settings-defaults">
      <p className="mb-3 text-sm text-mute">{t('settingsDefaults.note')}</p>
      {sections.length === 0 && <p data-testid="settings-defaults-empty">{t('settingsDefaults.empty')}</p>}
      {sections.map((s) => (
        <section key={s.section} className="card mb-3 p-4" data-testid={`settings-defaults-${s.section.replace('/', '-')}`}>
          <h2 className="font-bold">{s.section}</h2>
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="text-start text-mute"><th>{t('settingsDefaults.key')}</th><th>{t('settingsDefaults.shipped')}</th></tr>
            </thead>
            <tbody>
              {s.entries.map((e) => (
                <tr key={e.key} className="border-t border-line align-top">
                  <td className="py-1 pe-2 font-mono text-xs">{e.field ? `${e.key} → ${e.field}` : e.key}</td>
                  <td className="py-1 break-all">{formatResetValue(e.shipped)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}
