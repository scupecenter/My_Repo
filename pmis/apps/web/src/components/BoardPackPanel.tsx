import { useTranslation } from "react-i18next";
import { useBoardPackSettings, useBoardPackSettingsSave, useBoardPacks, useTelecomCompute } from "@/api/boardPack";
import { Select } from '@/components/ui/Select';
/** Governance board pack rendering/scheduling and telecom compute keys (11722). Off by default. */
export function BoardPackPanel() {
  const { t } = useTranslation();
  const settings = useBoardPackSettings(); const save = useBoardPackSettingsSave(); const compute = useTelecomCompute();
  const on = settings.data?.settings?.enabled === true;
  const packs = useBoardPacks(on);
  if (!settings.data) return null;
  const s = settings.data.settings;
  return (
    <section className="card space-y-4 p-4" data-testid="board-pack-panel">
      <div><h2 className="font-bold">{t("boardPack.title")}</h2><p className="text-sm text-mute">{t("boardPack.note")}</p></div>
      <form className="grid gap-3 sm:grid-cols-3" data-testid="board-pack-settings"
        onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget);
          const v = Object.fromEntries([...fd.entries()].map(([k, val]) => [k, String(val)]));
          save.mutate({ version: settings.data!.version, body: { reason: v.reason, enabled: "enabled" in v,
            cadence: v.cadence, day_of_month: Math.trunc(Number(v.day_of_month)), hour_utc: Math.trunc(Number(v.hour_utc)),
            format: v.format, sections: (s.sections ?? []), recipients: (s.recipients ?? []),
            max_sections: Math.trunc(Number(v.max_sections)), require_decisions_section: "require_decisions_section" in v,
            require_exceptions_section: "require_exceptions_section" in v } }); }}>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={s.enabled} data-testid="board-pack-enabled" />{t("boardPack.enabled")}</label>
        <label className="block text-sm">{t("boardPack.cadence")}
          <Select name="cadence" defaultValue={s.cadence} className="input mt-1 block w-full" data-testid="board-pack-cadence">
            <option value="monthly">{t("boardPack.monthly")}</option><option value="weekly">{t("boardPack.weekly")}</option></Select></label>
        <label className="block text-sm">{t("boardPack.format")}
          <Select name="format" defaultValue={s.format} className="input mt-1 block w-full">
            <option value="markdown">Markdown</option><option value="html">HTML</option></Select></label>
        <label className="block text-sm">{t("boardPack.day_of_month")}<input type="number" name="day_of_month" min={1} max={28} defaultValue={s.day_of_month} className="input mt-1 block w-full" /></label>
        <label className="block text-sm">{t("boardPack.hour_utc")}<input type="number" name="hour_utc" min={0} max={23} defaultValue={s.hour_utc} className="input mt-1 block w-full" /></label>
        <label className="block text-sm">{t("boardPack.max_sections")}<input type="number" name="max_sections" min={1} max={50} defaultValue={s.max_sections ?? 12} className="input mt-1 block w-full" data-testid="board-pack-max-sections" /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="require_decisions_section" defaultChecked={s.require_decisions_section !== false} data-testid="board-pack-require-decisions" />{t("boardPack.require_decisions_section")}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="require_exceptions_section" defaultChecked={s.require_exceptions_section !== false} data-testid="board-pack-require-exceptions" />{t("boardPack.require_exceptions_section")}</label>
        <label className="block text-sm">{t("boardPack.reason")}<input name="reason" required minLength={3} className="input mt-1 block w-full" data-testid="board-pack-reason" /></label>
        <button type="submit" className="btn btn-accent self-end" data-testid="board-pack-save" disabled={save.isPending}>{t("boardPack.save")}</button>
      </form>
      {on && (<div className="border-t border-line pt-3 text-sm" data-testid="board-pack-list">
        <p>{t("boardPack.next_run")}: {packs.data?.schedule?.next_run_at ?? "—"}</p>
        <button type="button" className="btn mt-2" data-testid="telecom-compute" disabled={compute.isPending}
          onClick={() => compute.mutate()}>{t("boardPack.compute_telecom")}</button>
        {compute.data && <pre className="mt-2 overflow-x-auto text-xs" data-testid="telecom-compute-result">{JSON.stringify(compute.data.metrics, null, 2)}</pre>}
        <ul className="mt-2 space-y-1">{(packs.data?.items ?? []).map((p) => (
          <li key={p.id}>{p.code} · {p.period} · {p.generated_at}</li>))}</ul>
      </div>)}
    </section>
  );
}
