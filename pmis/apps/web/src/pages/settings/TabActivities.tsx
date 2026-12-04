import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSetTabActivities, useTabActivities } from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { PlainInput } from '@/components/fieldTypeLibrary';

const toList = (s: string) => s.split(/[\s,;]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);

/**
 * Settings, Dashboard, tab activities (contract 0.15.1220): the Project Status activities the CW and TE tabs count (setting `dashboard.tab_activities`).
 * PMO always counts every activity. Own save, reason and audit row. A change applies from the next read of the dashboard.
 */
export function TabActivities() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useTabActivities();
  const set = useSetTabActivities();
  const [cw, setCw] = useState<string | null>(null);
  const [te, setTe] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="tab-activities-loading" />
      </fieldset>
    );
  const s = q.data;
  const curCw = cw ?? s.cw.join(", ");
  const curTe = te ?? s.te.join(", ");
  const body = { cw: toList(curCw), te: toList(curTe) };
  const changed = body.cw.join(",") !== s.cw.join(",") || body.te.join(",") !== s.te.join(",");
  const done = () => {
    setCw(null);
    setTe(null);
    setOpen(false);
  };
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="tab-activities">
      <legend className="px-1 text-sm font-semibold">{t("tabActivities.title")}</legend>
      <p className="text-xs text-mute">{t("tabActivities.note")}</p>
      <p className="mono text-xs text-mute" data-testid="tab-activities-version">{t("scopeMatch.version", { version: s.version })}</p>
      <label className="block text-sm">
        {t("tabActivities.cw")}
        <PlainInput type="text" code="tab-activities-cw" value={curCw} onChange={(nv) => setCw(nv)} extra={{ className: "input mt-1 w-64", testid: "tab-activities-cw" }} />
      </label>
      <label className="block text-sm">
        {t("tabActivities.te")}
        <PlainInput type="text" code="tab-activities-te" value={curTe} onChange={(nv) => setTe(nv)} extra={{ className: "input mt-1 w-64", testid: "tab-activities-te" }} />
      </label>
      <button className="btn btn-accent" data-testid="tab-activities-save" disabled={!changed} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="tab-activities-dialog"
          title={t("tabActivities.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate({ version: s.version, body: { ...body, reason } }, { onSuccess: () => { toast(t("settings.audited")); done(); } })
          }
        />
      )}
    </fieldset>
  );
}
