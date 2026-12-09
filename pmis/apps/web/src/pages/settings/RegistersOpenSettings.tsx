import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRegistersOpenSettings, useSetRegistersOpenSettings } from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

type Due = Record<string, string | null>;

/**
 * Settings, Dashboard, the card "Open work in every register" (contract 0.15.891, L4): the days after which a waiting record is idle, and per register the date field that
 * makes a waiting record overdue (default a field called due_date when the register has one). Setting `dashboard.registers_open`. Own save, reason and audit row.
 */
export function RegistersOpenSettings() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const toast = useToast();
  const q = useRegistersOpenSettings();
  const set = useSetRegistersOpenSettings();
  const [idle, setIdle] = useState<number | null>(null);
  const [due, setDue] = useState<Due | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="registers-open-loading" />
      </fieldset>
    );
  const s = q.data;
  const curIdle = idle ?? s.idle_days;
  const curDue: Due = due ?? (s.due_fields as Due);
  const changed = curIdle !== s.idle_days || JSON.stringify(curDue) !== JSON.stringify(s.due_fields);
  const dirty = (idle !== null || due !== null) && changed;
  const body = (reason: string) => ({ idle_days: curIdle, due_fields: curDue, reason });
  const done = () => {
    setIdle(null);
    setDue(null);
  };
  const shown = (key: string, def: string | null) => (Object.prototype.hasOwnProperty.call(curDue, key) ? (curDue[key] ?? "") : (def ?? ""));
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="registers-open">
      <legend className="px-1 text-sm font-semibold">{t("registersOpen.title")}</legend>
      <p className="text-xs text-mute">{t("registersOpen.note")}</p>
      <p className="mono text-xs text-mute" data-testid="registers-open-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <label className="block text-sm">
        {t("registersOpen.idle_days")}
        <input
          className="input mt-1 w-32"
          type="number"
          min={1}
          max={365}
          data-testid="registers-open-idle"
          value={curIdle}
          onChange={(e) => setIdle(Number(e.target.value))}
        />
      </label>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-start text-mute">
            <th className="text-start">{t("registersOpen.register")}</th>
            <th className="text-start">{t("registersOpen.due_field")}</th>
          </tr>
        </thead>
        <tbody>
          {s.registers.map((r) => (
            <tr key={r.register_key}>
              <td>{(ar && r.name_ar) || r.name_en}</td>
              <td>
                <select
                  className="input w-64"
                  data-testid={`registers-open-due-${r.register_key}`}
                  aria-label={`${t("registersOpen.due_field")} - ${(ar && r.name_ar) || r.name_en}`}
                  value={shown(r.register_key, r.due_source === "default" ? r.due_field : null)}
                  onChange={(e) => setDue({ ...curDue, [r.register_key]: e.target.value === "" ? null : e.target.value })}
                >
                  <option value="">{t("registersOpen.none")}</option>
                  {r.date_fields.map((f) => (
                    <option key={f.code} value={f.code}>
                      {(ar && f.label_ar) || f.label_en}
                      {r.due_source === "default" && r.due_field === f.code ? ` (${t("registersOpen.default_tag")})` : ""}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <UnsavedGuard
        scope="settings"
        dirty={dirty}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: s.version, body: body(reason) },
              {
                onSuccess: () => {
                  done();
                  res(true);
                },
                onError: () => res(false),
              },
            ),
          )
        }
      />
      <button className="btn btn-accent" data-testid="registers-open-save" disabled={!dirty} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="registers-open-dialog"
          title={t("registersOpen.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: body(reason) },
              {
                onSuccess: () => {
                  toast(t("settings.audited"));
                  setOpen(false);
                  done();
                },
              },
            )
          }
        />
      )}
    </fieldset>
  );
}
