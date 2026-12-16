import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "@/api/client";
import {
  PLC_RISK_DOOR_DEFAULTS,
  PLC_RISK_DOOR_KEYS,
  plcRiskContextLabel,
  type PlcRiskDoorSettings,
  type PlcRiskLinkRow,
} from "@/lib/pmoRisk";

// PLC risk doors screen (carrier #3869, migration 9924): stored door
// settings and stored PLC risk links on the cross-project risk page.
// The server decides every verdict; this card only shows the switches
// an admin may change (with a reason) and the links with their project
// / PLC version / stage / WBS context by reference. AI, external-read,
// export, sensitive export and notification emit stay off until an
// admin enables them; AI/Ask is proposal + diff + draft only and no
// door here writes outside the system.

interface PlcSettingsState {
  settings: PlcRiskDoorSettings;
  version: number;
  updated_at: string | null;
}

export function PlcRiskPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const settingsQuery = useQuery({
    queryKey: ["plc-risk-settings"],
    queryFn: () => api.get<PlcSettingsState>("/pmo/risks/plc/settings"),
  });
  const linksQuery = useQuery({
    queryKey: ["plc-risk-links"],
    queryFn: () =>
      api.get<{ items: PlcRiskLinkRow[]; exceptions: unknown[] }>(
        "/pmo/risks/plc/links",
      ),
  });
  const save = useMutation({
    mutationFn: (body: {
      settings: PlcRiskDoorSettings;
      reason: string;
      version?: number;
    }) => api.put<PlcSettingsState>("/pmo/risks/plc/settings", { body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["plc-risk-settings"] });
    },
  });
  if (!settingsQuery.data) return null;
  const st = settingsQuery.data.settings;
  const items = linksQuery.data?.items ?? [];
  return (
    <section
      className="space-y-3 rounded-lg border border-line bg-card p-4"
      data-testid="plc-risk-panel"
    >
      <h2 className="font-semibold">
        {t("pmoRisk.plc_title", { defaultValue: "PLC risk doors" })}
      </h2>
      <p className="text-sm text-mute">
        {t("pmoRisk.plc_note", {
          defaultValue:
            "Stored door switches and PLC risk links. Risky doors are off by default; AI proposes drafts only.",
        })}
      </p>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const settings = {
            ...Object.fromEntries(
              PLC_RISK_DOOR_KEYS.map((k) => [k, fd.has(k)]),
            ),
            // Echo the stored initiation whole: this card edits only
            // the nine switches and must never reset it to defaults.
            ...(st.initiation ? { initiation: st.initiation } : {}),
          } as unknown as PlcRiskDoorSettings;
          save.mutate({
            settings,
            reason: String(fd.get("reason") ?? ""),
            version: settingsQuery.data.version,
          });
        }}
      >
        <div className="grid gap-2 sm:grid-cols-2">
          {PLC_RISK_DOOR_KEYS.map((key) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name={key}
                defaultChecked={st[key] ?? PLC_RISK_DOOR_DEFAULTS[key]}
                data-testid={`plc-risk-${key}`}
              />
              {t(`pmoRisk.plc_${key}`, { defaultValue: key })}
            </label>
          ))}
        </div>
        <label className="block text-sm font-semibold">
          {t("pmoRisk.plc_reason", { defaultValue: "Reason" })}
          <input
            name="reason"
            required
            minLength={3}
            maxLength={500}
            className="w-full rounded-md border border-line bg-card px-2 py-1 text-sm"
            data-testid="plc-risk-reason"
          />
        </label>
        <button
          type="submit"
          className="rounded-md bg-primary px-3 py-1 text-sm text-white"
          data-testid="plc-risk-save"
        >
          {t("pmoRisk.plc_save", { defaultValue: "Save PLC risk doors" })}
        </button>
      </form>
      {items.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="plc-risk-links">
          {items.map((row) => (
            <li key={row.risk_id}>
              <span className="font-semibold">{row.title}</span>{" "}
              <span>{row.band}</span> <span>{row.status}</span>{" "}
              <span className="text-mute">{plcRiskContextLabel(row)}</span>
              {row.register_bound && (
                <span>
                  {" "}
                  {t("pmoRisk.plc_register", { defaultValue: "register" })}:{" "}
                  {row.register_visible
                    ? `${row.register_code ?? ""} ${row.register_status ?? ""} ${row.register_band ?? ""}`.trim()
                    : t("pmoRisk.plc_register_hidden", {
                        defaultValue: "bound, not visible in your regions",
                      })}
                </span>
              )}
              {row.residual_band && (
                <span>
                  {" "}
                  {t("pmoRisk.plc_residual", { defaultValue: "residual" })}:{" "}
                  {row.residual_band}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default PlcRiskPanel;
