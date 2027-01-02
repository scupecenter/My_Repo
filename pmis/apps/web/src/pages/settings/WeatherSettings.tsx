import { useState } from "react";
import { fieldAria } from '@/lib/fields';
import { useTranslation } from "react-i18next";
import { useWeatherConfig, useSetWeatherConfig, useTestWeatherConfig, useDeleteWeatherConfig, type WeatherConfigInput } from "@/api/weather";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { WeatherCredit } from "@/components/WeatherBadge";
import { fieldErrors } from "@/lib/fields";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { FieldErr } from "./Calendar";
import { Select } from '@/components/ui/Select';
import { WeatherMobilePanel } from '@/components/mobile/WeatherMobilePanel';

const MAP_FIELDS = ["date", "cond", "tmax", "tmin", "rain_mm", "rain_prob", "wind_kmh", "gust_kmh"] as const;
const NUM: { key: "days" | "refresh_minutes" | "rain_mm" | "wind_kmh" | "heat_c"; min: number; max: number; step: number }[] = [
  { key: "days", min: 1, max: 7, step: 1 },
  { key: "refresh_minutes", min: 60, max: 1440, step: 30 },
  { key: "rain_mm", min: 1, max: 500, step: 1 },
  { key: "wind_kmh", min: 10, max: 300, step: 5 },
  { key: "heat_c", min: 20, max: 60, step: 1 },
];

/**
 * Settings, Screens, Weather (contract 0.15.2770, N-136): the weather forecast per site on the Site Map and the Daily Plan. OFF by default. Two free sources, no key and no cost.
 * The server asks the source (never the browser), so the pages' security policy is unchanged. The thresholds mark a day as a risk (heavy rain, strong wind, heat).
 * Own save, reason, If-Match and audit row.
 */
export function WeatherSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWeatherConfig();
  const save = useSetWeatherConfig();
  const test = useTestWeatherConfig();
  const del = useDeleteWeatherConfig();
  const [delOpen, setDelOpen] = useState(false);
  const [draft, setDraft] = useState<WeatherConfigInput | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="weather-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="weather-settings-loading" />;
  const s = q.data;
  const v: WeatherConfigInput = draft ?? { enabled: s.enabled, provider: s.provider, days: s.days, refresh_minutes: s.refresh_minutes, rain_mm: s.rain_mm, wind_kmh: s.wind_kmh, heat_c: s.heat_c, field_mapping: s.field_mapping ?? {}, conflict_policy: s.conflict_policy ?? "keep_last_good" };
  const badMap = Object.values(v.field_mapping ?? {}).some((target) => !/^[a-z][a-z0-9_]{0,60}$/.test(target) || /secret|token|password|api_key/.test(target));
  const bad = badMap || NUM.some((n) => !Number.isInteger(v[n.key]) || v[n.key] < n.min || v[n.key] > n.max);
  return (
    <div className="space-y-4" data-testid="page-weather-settings" data-catalog-tab="7" data-catalog-tab-key="location_data" data-default-enabled="false">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("weatherSettings.title")}</h2><p className="text-sm text-mute">{t("weatherSettings.note")}</p></div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="weather-enabled" checked={v.enabled} onChange={(e) => setDraft({ ...v, enabled: e.target.checked })} />
          {t("weatherSettings.enabled")}
        </label>
        <FieldErr errs={errs} path="/enabled" />
        <label className="block text-sm">
          <span className="font-semibold">{t("weatherSettings.provider")}</span>
          <Select className="input mt-1 w-full max-w-xl" data-testid="weather-provider" value={v.provider} onChange={(e) => setDraft({ ...v, provider: e.target.value as WeatherConfigInput["provider"] })} {...fieldAria(errs, '/provider')}>
            <option value="open_meteo">{t("weatherSettings.p_open_meteo")}</option>
            <option value="met_no">{t("weatherSettings.p_met_no")}</option>
          </Select>
          <span className="block text-xs text-mute" data-testid="weather-provider-note">{t(`weatherSettings.n_${v.provider}`)}</span>
          <span className="mt-1 block"><WeatherCredit provider={v.provider} /></span>
          <FieldErr errs={errs} path="/provider" />
        </label>
        <div className="flex flex-wrap gap-4">
          {NUM.map((n) => (
            <label key={n.key} className="block text-sm">
              <span className="font-semibold">{t(`weatherSettings.${n.key}`)}</span>
              <input type="number" dir="ltr" className="input mt-1 w-28" min={n.min} max={n.max} step={n.step} data-testid={`weather-${n.key}`} value={Number.isFinite(v[n.key]) ? v[n.key] : ""}
                onChange={(e) => setDraft({ ...v, [n.key]: e.target.value === "" ? Number.NaN : Number(e.target.value) })}  {...fieldAria(errs, `/${n.key}`)}/>
              <span className="block text-xs text-mute">{t(`weatherSettings.${n.key}_hint`, { min: n.min, max: n.max })}</span>
              <FieldErr errs={errs} path={`/${n.key}`} />
            </label>
          ))}
        </div>
        {bad && <p role="alert" className="text-xs text-lateInk" data-testid="weather-invalid">{t("weatherSettings.invalid")}</p>}
        <label className="block text-sm">
          <span className="font-semibold">{t("weatherSettings.conflict_policy")}</span>
          <Select className="input mt-1 w-full max-w-xl" data-testid="weather-conflict-policy" value={v.conflict_policy ?? "keep_last_good"} onChange={(e) => setDraft({ ...v, conflict_policy: e.target.value as WeatherConfigInput["conflict_policy"] })} {...fieldAria(errs, '/conflict_policy')}>
            <option value="keep_last_good">{t("weatherSettings.cp_keep_last_good")}</option>
            <option value="provider_wins">{t("weatherSettings.cp_provider_wins")}</option>
            <option value="manual">{t("weatherSettings.cp_manual")}</option>
          </Select>
          <FieldErr errs={errs} path="/conflict_policy" />
        </label>
        <div className="space-y-2">
          <p className="text-sm font-semibold">{t("weatherSettings.field_mapping")}</p>
          <p className="text-xs text-mute">{t("weatherSettings.field_mapping_hint")}</p>
          <div className="flex flex-wrap gap-4">
            {MAP_FIELDS.map((f) => (
              <label key={f} className="block text-sm">
                <span className="font-semibold">{t(`weatherSettings.fm_${f}`)}</span>
                <input type="text" dir="ltr" className="input mt-1 w-36" data-testid={`weather-map-${f}`} value={v.field_mapping?.[f] ?? ""}
                  onChange={(e) => { const field_mapping = { ...(v.field_mapping ?? {}) }; if (e.target.value) field_mapping[f] = e.target.value; else delete field_mapping[f]; setDraft({ ...v, field_mapping }); }} {...fieldAria(errs, '/field_mapping')} />
              </label>
            ))}
          </div>
          <FieldErr errs={errs} path="/field_mapping" />
        </div>
      </section>
      {s.updated_by && <p className="text-xs text-mute">{t("tstd.settings_updated", { name: s.updated_by.display_name, at: s.updated_at ?? "" })}</p>}
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t("ui.guard_settings")}
        onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setDraft(null); res(true); }, onError: () => res(false) }))} />
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="weather-save" disabled={!draft || bad} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid="weather-discard" disabled={!draft} onClick={() => setDraft(null)}>{t("common.cancel")}</button>
        <button type="button" className="btn" data-testid="weather-test" disabled={bad || test.isPending}
          onClick={() => test.mutate({ ...v, reason: "weather test connection" }, { onSuccess: (r) => toast(t(r.ok ? "weatherSettings.test_ok" : "weatherSettings.test_failed")), onError: () => toast(t("weatherSettings.test_failed")) })}>
          {t("weatherSettings.test")}
        </button>
        <button type="button" className="btn" data-testid="weather-delete" disabled={del.isPending} onClick={() => setDelOpen(true)}>{t("weatherSettings.delete")}</button>
      </div>
      <WeatherMobilePanel />
      {test.data && <p className="text-xs text-mute" data-testid="weather-test-result">{t(test.data.ok ? "weatherSettings.test_ok" : "weatherSettings.test_failed")}</p>}
      {delOpen && (
        <FormDialog open onClose={() => setDelOpen(false)} testid="weather-delete-dialog" title={t("weatherSettings.delete")} busy={del.isPending} error={del.isError ? errText(del.error, t) : null}
          onSubmit={(reason) => del.mutate({ version: s.version, reason }, { onSuccess: () => { toast(t("settings.audited")); setDelOpen(false); setDraft(null); } })} />
      )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="weather-dialog" title={t("weatherSettings.title")} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { ...v, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </div>
  );
}
