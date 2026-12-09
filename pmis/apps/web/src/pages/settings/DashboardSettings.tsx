import { FlowSettingsPanel } from './FlowSettings';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Columns2, Square } from "lucide-react";
import { TargetPolicyPanel } from "./TargetPolicyPanel";
import { useDashboardTargetPolicy } from "@/api/settings";
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useDashboardSettings,
  useSetDashboardSettings,
  type DashboardSettings as Settings,
  type DashboardSettingsInput,
  type DashboardTab,
} from "@/api/dashboardSettings";
import { usePartialCredit, useSetPartialCredit } from "@/api/partialCredit";
import { useSetWidgetRegistry, useWidgetRegistry } from "@/api/widgetRegistry";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";
import { moveRow, setSection, tabRows, toggleWidth, toLayout, type CardRow } from "../dashboardLayout";
import { QueryFallback } from '@/components/States';
import { FinanceReadersPanel } from "./FinanceReadersPanel";
import { ProgressRag } from "./ProgressRag";
import { SettingsChangeLog } from "./SettingsChangeLog";
import { CurveSource } from "./CurveSource";
import { ForecastMethod } from "./ForecastMethod";
import { ForecastWindow } from "./ForecastWindow";
import { SnapshotSchedule } from "./SnapshotSchedule";
import { TabActivities } from "./TabActivities";
import { SiteComplexitySwitch } from "./SiteComplexitySwitch";
import { HealthBands } from "./HealthBands";
import { CustomWidgets } from "./CustomWidgets";
import { ShareLinksCard } from '@/components/DashboardShare';

const TABS: DashboardTab[] = ["pmo", "cw", "te"];
type Thresholds = DashboardSettingsInput["thresholds"];

/** The editable copy of the setting: the rows of each tab are kept in display order, so every card is listed once. */
function fromSettings(s: Settings) {
  const cards = s.catalogue.cards.map((c) => c.code);
  const rows = Object.fromEntries(
    TABS.map((tab) => [tab, tabRows(s.tabs[tab], cards)]),
  ) as Record<DashboardTab, CardRow[]>;
  return { targets: s.targets, thresholds: s.thresholds as Thresholds, rows };
}

function toInput(d: ReturnType<typeof fromSettings>): DashboardSettingsInput {
  return {
    targets: d.targets,
    thresholds: d.thresholds,
    tabs: {
      pmo: toLayout(d.rows.pmo),
      cw: toLayout(d.rows.cw),
      te: toLayout(d.rows.te),
    },
  };
}

/**
 * Settings, Dashboard (contract 0.15.24, F20): the targets (sites per batch, monthly On-Air), the green and amber thresholds of each KPI, and the cards of each
 * dashboard tab with their order. Global only: the per-user layout stays in the browser. The save needs admin.settings edit for all regions and a reason.
 */
export function DashboardSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useDashboardSettings();
  const set = useSetDashboardSettings();
  const policy = useDashboardTargetPolicy();
  const [draft, setDraft] = useState<ReturnType<typeof fromSettings> | null>(
    null,
  );
  const [open, setOpen] = useState(false);
  const [addCustom, setAddCustom] = useState(false);
  const label = (x: { label_en: string; label_ar: string }) =>
    (i18n.language === "ar" && x.label_ar) || x.label_en;

  if (!q.data)
    return (
      <section className="card p-4" data-testid="page-dashboard-settings">
        <QueryFallback queries={[q]} testid="dash-settings-loading" />
      </section>
    );
  const s = q.data;
  const cur = draft ?? fromSettings(s);
  const cardsOf = Object.fromEntries(
    s.catalogue.cards.map((c) => [c.code, c]),
  ) as Record<string, (typeof s.catalogue.cards)[number]>;
  const setTab = (tab: DashboardTab, rows: CardRow[]) =>
    setDraft({ ...cur, rows: { ...cur.rows, [tab]: rows } });
  const setThreshold = (
    code: string,
    edge: "green" | "amber",
    value: string,
  ) => {
    const prev = cur.thresholds[code] ?? { green: 0, amber: 0 };
    const n = value === "" ? NaN : Number(value);
    setDraft({
      ...cur,
      thresholds: { ...cur.thresholds, [code]: { ...prev, [edge]: n } },
    });
  };
  const setTarget = (
    key: "sites_per_batch" | "monthly_on_air",
    value: string,
  ) =>
    setDraft({
      ...cur,
      targets: { ...cur.targets, [key]: value === "" ? null : Number(value) },
    });
  const invalid = s.catalogue.kpis.some((k) => {
    const th = cur.thresholds[k.code];
    if (!th || !Number.isFinite(th.green) || !Number.isFinite(th.amber))
      return true;
    return k.direction === "higher" ? th.green < th.amber : th.green > th.amber;
  });

  return (
    <>
    <section
      className="card space-y-4 p-4"
      data-testid="page-dashboard-settings"
    >
      <h2 className="font-bold">{t("dashSettings.title")}</h2>
      <p className="text-sm text-mute">{t("dashSettings.note")}</p>
      <p className="mono text-xs text-mute" data-testid="dsettings-version">
        {t("scopeMatch.version", { version: s.version })}
        {draft && <span className="chip ms-2">{t("scopeMatch.unsaved")}</span>}
      </p>

      <TargetPolicyPanel />

      {policy.data?.manual_override ? (
        <fieldset
          className="space-y-2 rounded-md border border-line p-3"
          data-testid="dsettings-targets"
        >
          <legend className="px-1 text-sm font-semibold">
            {t("dashSettings.targets")}
          </legend>
          <label className="block text-sm">
            {t("dashSettings.sites_per_batch")}
            <input
              type="number"
              min={0}
              className="input mt-1 w-32"
              data-testid="dsettings-sites-per-batch"
              value={cur.targets.sites_per_batch ?? ""}
              onChange={(e) => setTarget("sites_per_batch", e.target.value)}
            />
          </label>
          <label className="block text-sm">
            {t("dashSettings.monthly_on_air")}
            <input
              type="number"
              min={0}
              className="input mt-1 w-32"
              data-testid="dsettings-monthly-on-air"
              value={cur.targets.monthly_on_air ?? ""}
              onChange={(e) => setTarget("monthly_on_air", e.target.value)}
            />
          </label>
        </fieldset>
      ) : (
        <p className="rounded-md border border-line p-3 text-sm text-mute" data-testid="dsettings-targets-derived">
          {t("dashSettings.targets_derived")}
        </p>
      )}

      <SnapshotSchedule />
      <TabActivities />
      <SiteComplexitySwitch />
      <ProgressRag />
      <CurveSource />
      <ForecastMethod />
      <ForecastWindow />
      <HealthBands />
      <SettingsChangeLog scope="dashboard" />

      <fieldset
        className="space-y-2 rounded-md border border-line p-3"
        data-testid="dsettings-thresholds"
      >
        <legend className="px-1 text-sm font-semibold">
          {t("dashSettings.thresholds")}
        </legend>
        <p className="text-xs text-mute">{t("dashSettings.thresholds_note")}</p>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-start text-mute">
              <th className="text-start font-semibold">
                {t("dashSettings.kpi")}
              </th>
              <th className="text-start font-semibold">
                {t("dashSettings.direction")}
              </th>
              <th className="text-start font-semibold">
                {t("dashSettings.green")}
              </th>
              <th className="text-start font-semibold">
                {t("dashSettings.amber")}
              </th>
            </tr>
          </thead>
          <tbody>
            {s.catalogue.kpis.map((k) => (
              <tr key={k.code} data-testid={`dsettings-kpi-${k.code}`}>
                <td className="py-1 pe-2">
                  {label(k)}{" "}
                  <span className="text-xs text-mute">
                    ({t(`dashSettings.unit_${k.unit}`)})
                  </span>
                </td>
                <td className="py-1 pe-2 text-mute">
                  {t(`dashSettings.dir_${k.direction}`)}
                </td>
                <td className="py-1 pe-2">
                  <input
                    type="number"
                    aria-label={`${label(k)} ${t("dashSettings.green")}`}
                    className="input w-24"
                    data-testid={`dsettings-green-${k.code}`}
                    value={
                      Number.isFinite(cur.thresholds[k.code]?.green)
                        ? cur.thresholds[k.code]!.green
                        : ""
                    }
                    onChange={(e) =>
                      setThreshold(k.code, "green", e.target.value)
                    }
                  />
                </td>
                <td className="py-1">
                  <input
                    type="number"
                    aria-label={`${label(k)} ${t("dashSettings.amber")}`}
                    className="input w-24"
                    data-testid={`dsettings-amber-${k.code}`}
                    value={
                      Number.isFinite(cur.thresholds[k.code]?.amber)
                        ? cur.thresholds[k.code]!.amber
                        : ""
                    }
                    onChange={(e) =>
                      setThreshold(k.code, "amber", e.target.value)
                    }
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </fieldset>

      {TABS.map((tab) => {
        const rows = cur.rows[tab];
        return (
          <fieldset
            key={tab}
            className="space-y-2 rounded-md border border-line p-3"
            data-testid={`dsettings-tab-${tab}`}
          >
            <legend className="px-1 text-sm font-semibold">
              {t(`dashSettings.tab_${tab}`)}
            </legend>
            <ol className="space-y-1 text-sm">
              {rows.map((r, i) => (
                <li
                  key={r.code}
                  className="flex flex-wrap items-center gap-2"
                  data-testid={`dsettings-row-${tab}-${r.code}`}
                >
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      data-testid={`dsettings-shown-${tab}-${r.code}`}
                      checked={r.shown}
                      onChange={(e) =>
                        setTab(
                          tab,
                          rows.map((x) =>
                            x.code === r.code
                              ? { ...x, shown: e.target.checked }
                              : x,
                          ),
                        )
                      }
                    />
                    {label(cardsOf[r.code]!)}
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost p-1"
                    aria-label={t("dashSettings.move_up", {
                      name: label(cardsOf[r.code]!),
                    })}
                    data-testid={`dsettings-up-${tab}-${r.code}`}
                    disabled={i === 0}
                    onClick={() => setTab(tab, moveRow(rows, i, -1))}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost p-1"
                    aria-label={t("dashSettings.move_down", {
                      name: label(cardsOf[r.code]!),
                    })}
                    data-testid={`dsettings-down-${tab}-${r.code}`}
                    disabled={i === rows.length - 1}
                    onClick={() => setTab(tab, moveRow(rows, i, 1))}
                  >
                    <ArrowDown size={14} />
                  </button>
                  {/* DB-R: the default width, left/right arrows of a half card and the heading above it, for everyone who has no layout of their own */}
                  {r.half && (
                    <>
                      <button type="button" className="btn btn-ghost p-1" disabled={i === 0} title={t("dashWidgets.left_hint")} aria-label={t("dashWidgets.left", { name: label(cardsOf[r.code]!) })} data-testid={`dsettings-left-${tab}-${r.code}`} onClick={() => setTab(tab, moveRow(rows, i, -1))}>
                        <ArrowLeft size={14} className="rtl:hidden" />
                        <ArrowRight size={14} className="hidden rtl:block" />
                      </button>
                      <button type="button" className="btn btn-ghost p-1" disabled={i === rows.length - 1} title={t("dashWidgets.right_hint")} aria-label={t("dashWidgets.right", { name: label(cardsOf[r.code]!) })} data-testid={`dsettings-right-${tab}-${r.code}`} onClick={() => setTab(tab, moveRow(rows, i, 1))}>
                        <ArrowRight size={14} className="rtl:hidden" />
                        <ArrowLeft size={14} className="hidden rtl:block" />
                      </button>
                    </>
                  )}
                  <button type="button" className="btn btn-ghost p-1" aria-pressed={!!r.half} title={r.half ? t("dashWidgets.width_full_hint") : t("dashWidgets.width_half_hint")} aria-label={t("dashWidgets.width", { name: label(cardsOf[r.code]!) })} data-testid={`dsettings-width-${tab}-${r.code}`} onClick={() => setTab(tab, toggleWidth(rows, r.code))}>
                    {r.half ? <Columns2 size={14} /> : <Square size={14} />}
                  </button>
                  <input
                    type="text"
                    className="input w-40"
                    maxLength={60}
                    value={r.section ?? ""}
                    placeholder={t("dashWidgets.section_placeholder")}
                    title={t("dashWidgets.section_hint")}
                    aria-label={t("dashWidgets.section", { name: label(cardsOf[r.code]!) })}
                    data-testid={`dsettings-section-${tab}-${r.code}`}
                    onChange={(e) => setTab(tab, setSection(rows, r.code, e.target.value))}
                  />
                </li>
              ))}
            </ol>
            {/* Add widget: a card of the catalogue that this tab hides, or a new custom metric (contract 0.15.594) */}
            <label className="flex flex-wrap items-center gap-2 text-sm" title={t("dashSettings.add_widget_hint")}>
              {t("dashSettings.add_widget")}
              <select
                className="input w-auto"
                data-testid={`dsettings-add-${tab}`}
                value=""
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "__custom") setAddCustom(true);
                  else if (v) {
                    const row = rows.find((x) => x.code === v)!;
                    setTab(tab, [...rows.filter((x) => x.shown), { ...row, shown: true }, ...rows.filter((x) => !x.shown && x.code !== v)]);
                  }
                }}
              >
                <option value="">{t("dashSettings.add_widget_pick")}</option>
                {rows.filter((x) => !x.shown).map((x) => (
                  <option key={x.code} value={x.code}>{label(cardsOf[x.code]!)}</option>
                ))}
                <option value="__custom">{t("customWidgets.new")}</option>
              </select>
            </label>
          </fieldset>
        );
      })}
      <CustomWidgets addOpen={addCustom} onAddClose={() => setAddCustom(false)} />

      <FinanceReadersPanel />
      {invalid && (
        <p
          role="alert"
          className="text-sm text-lateInk"
          data-testid="dsettings-invalid"
        >
          {t("dashSettings.invalid")}
        </p>
      )}
      <UnsavedGuard scope="settings" dirty={!!draft && !invalid} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: s.version, body: { ...toInput(cur), reason } }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      <button
        className="btn btn-accent"
        data-testid="dsettings-save"
        disabled={!draft || invalid}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="dsettings-dialog"
          title={t("dashSettings.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: { ...toInput(cur), reason } },
              {
                onSuccess: () => {
                  toast(t("settings.audited"));
                  setOpen(false);
                  setDraft(null);
                },
              },
            )
          }
        />
      )}
    </section>
    <FlowSettingsPanel />
    <PartialCreditCard />
      <WidgetRegistryCard />
      <ShareLinksCard />
    </>
  );
}

/** Migration 0543: the partial-credit switch of the progress calculation (off by default). A separate setting with its own audited save. */
function PartialCreditCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePartialCredit();
  const set = useSetPartialCredit();
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <section className="card p-4" data-testid="partial-credit-card">
        <QueryFallback queries={[q]} testid="partial-credit-loading" />
      </section>
    );
  const s = q.data;
  return (
    <section className="card space-y-2 p-4" data-testid="partial-credit-card">
      <h2 className="font-bold">{t("dashSettings.partial_credit_title")}</h2>
      <p className="text-sm text-mute">{t("dashSettings.partial_credit_note")}</p>
      <p className="text-sm" data-testid="partial-credit-state">
        {s.enabled ? t("dashSettings.partial_credit_on") : t("dashSettings.partial_credit_off")}
      </p>
      <button className="btn" data-testid="partial-credit-change" onClick={() => setOpen(true)}>
        {s.enabled ? t("dashSettings.partial_credit_turn_off") : t("dashSettings.partial_credit_turn_on")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="partial-credit-dialog"
          title={t("dashSettings.partial_credit_title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: { enabled: !s.enabled, reason } },
              {
                onSuccess: () => {
                  toast(t("settings.audited"));
                  setOpen(false);
                },
              },
            )
          }
        />
      )}
    </section>
  );
}

/** ENG-26 (migration 3090): the switch of the shared widget and KPI registry (off by default) and the list it holds. */
function WidgetRegistryCard() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useWidgetRegistry();
  const set = useSetWidgetRegistry();
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <section className="card p-4" data-testid="widget-registry-card">
        <QueryFallback queries={[q]} testid="widget-registry-loading" />
      </section>
    );
  const s = q.data;
  return (
    <section className="card space-y-2 p-4" data-testid="widget-registry-card">
      <h2 className="font-bold">{t("dashSettings.widget_registry_title")}</h2>
      <p className="text-sm text-mute">{t("dashSettings.widget_registry_note")}</p>
      <p className="text-sm" data-testid="widget-registry-state">
        {s.enabled ? t("dashSettings.widget_registry_on") : t("dashSettings.widget_registry_off")}
      </p>
      <button className="btn" data-testid="widget-registry-change" onClick={() => setOpen(true)}>
        {s.enabled ? t("dashSettings.widget_registry_turn_off") : t("dashSettings.widget_registry_turn_on")}
      </button>
      <details>
        <summary className="cursor-pointer text-sm">
          {t("dashSettings.widget_registry_where")} ({t("dashSettings.widget_registry_count", { n: s.entries.length })})
        </summary>
        <table className="mt-2 w-full text-sm" data-testid="widget-registry-table">
          <tbody>
            {s.entries.map((e) => (
              <tr key={`${e.surface}-${e.kind}-${e.code}`}>
                <td className="pe-2 font-mono">{e.code}</td>
                <td className="pe-2">{(i18n.language === "ar" && e.label_ar) || e.label_en}</td>
                <td className="pe-2 text-mute">{e.surface} / {e.kind}</td>
                <td className="text-mute">{e.register_key ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="widget-registry-dialog"
          title={t("dashSettings.widget_registry_title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: { enabled: !s.enabled, reason } },
              {
                onSuccess: () => {
                  toast(t("settings.audited"));
                  setOpen(false);
                },
              },
            )
          }
        />
      )}
    </section>
  );
}
