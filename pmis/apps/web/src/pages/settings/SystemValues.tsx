import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSetSystemValues, useSystemValues, type SystemValueData, type SystemValueItem } from "@/api/systemValues";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { fieldErrors } from "@/lib/fields";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { FieldErr } from "./Calendar";

/** The groups of the screen, in order. Each group is a card; the keys, kinds and limits come from the server catalogue. */
const SYSTEM_VALUE_GROUPS = ["system", "timing", "knowledge", "backup", "search_engine", "scoring_engine", "contract_engine", "label_engine", "attachment_engine", "pmo"] as const;

const slug = (key: string) => key.replace(/[^a-z0-9]+/gi, "_");

/** A list value is edited as comma separated whole numbers. */
const parseList = (s: string): number[] => s.split(/[,\s،]+/).filter((x) => x !== "").map(Number);
const intOk = (n: unknown, it: SystemValueItem) => typeof n === "number" && Number.isInteger(n) && n >= (it.min ?? -Infinity) && n <= (it.max ?? Infinity);
/** A text value is at most `max` characters and, when the catalogue carries a pattern, matches it (empty means unset). */
const strOk = (v: unknown, it: SystemValueItem) => {
  if (typeof v !== "string" || v.length > (it.max ?? 253)) return false;
  if (!it.pattern || v === "") return true;
  try { return new RegExp(it.pattern).test(v); } catch { return true; }
};

export function itemInvalid(it: SystemValueItem, v: SystemValueData): boolean {
  if (it.kind === "int") return !intOk(v, it);
  if (it.kind === "int_list") return !Array.isArray(v) || v.length < (it.min_items ?? 1) || v.length > (it.max_items ?? 200) || v.some((n) => !intOk(n, it));
  if (it.kind === "bool") return typeof v !== "boolean";
  if (it.kind === "string") return !strOk(v, it);
  if (it.kind === "enum") return typeof v !== "string" || !((it.values ?? []).includes(v));
  return false;
}

function Group({ group }: { group: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSystemValues(group);
  const save = useSetSystemValues(group);
  const [draft, setDraft] = useState<Record<string, SystemValueData>>({});
  const [text, setText] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid={`sv-${group}-error`}>{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid={`sv-${group}-loading`} />;
  const s = q.data;
  const dirtyKeys = Object.keys(draft);
  const dirty = dirtyKeys.length > 0;
  const bad = s.items.some((it) => it.key in draft && itemInvalid(it, draft[it.key]!));
  const reset = () => { setDraft({}); setText({}); };
  const submit = (reason: string, done: (ok: boolean) => void) =>
    save.mutate({ version: s.version, body: { values: draft, reason } }, { onSuccess: () => { toast(t("settings.audited")); reset(); done(true); }, onError: () => done(false) });
  return (
    <section className="card space-y-3 p-4" data-testid={`sv-${group}`}>
      <div><h2 className="font-bold">{t(`systemValues.group_${group}`)}</h2><p className="text-sm text-mute">{t(`systemValues.group_${group}_note`)}</p></div>
      <div className="flex flex-wrap gap-4">
        {s.items.map((it) => {
          const k = slug(it.key);
          const cur = (it.key in draft ? draft[it.key] : it.value) as SystemValueData;
          const invalid = it.key in draft && itemInvalid(it, cur);
          return (
            <label key={it.key} className="block text-sm">
              <span className="font-semibold">{t(`systemValues.key_${k}`)}</span>
              {it.kind === "bool" ? (
                <input type="checkbox" className="mt-1 block" data-testid={`sv-${k}`} checked={cur === true} onChange={(e) => setDraft({ ...draft, [it.key]: e.target.checked })} />
              ) : it.kind === "int_list" ? (
                <input dir="ltr" className="input mt-1 w-56" aria-invalid={invalid || undefined} data-testid={`sv-${k}`}
                  value={text[it.key] ?? (Array.isArray(cur) ? cur.join(", ") : "")}
                  onChange={(e) => { setText({ ...text, [it.key]: e.target.value }); setDraft({ ...draft, [it.key]: parseList(e.target.value) }); }} />
              ) : it.kind === "string" ? (
                <input dir="ltr" className="input mt-1 w-80" maxLength={it.max ?? 253} aria-invalid={invalid || undefined} data-testid={`sv-${k}`}
                  value={typeof cur === "string" ? cur : ""} onChange={(e) => setDraft({ ...draft, [it.key]: e.target.value })} />
              ) : it.kind === "enum" ? (
                <select dir="ltr" className="input mt-1 w-56" aria-invalid={invalid || undefined} data-testid={`sv-${k}`}
                  value={typeof cur === "string" ? cur : ""} onChange={(e) => setDraft({ ...draft, [it.key]: e.target.value })}>
                  {(it.values ?? []).map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              ) : (
                <input type="number" dir="ltr" className="input mt-1 w-32" min={it.min} max={it.max} step={1} aria-invalid={invalid || undefined} data-testid={`sv-${k}`}
                  value={typeof cur === "number" && Number.isFinite(cur) ? cur : ""} onChange={(e) => setDraft({ ...draft, [it.key]: e.target.value === "" ? Number.NaN : Number(e.target.value) })} />
              )}
              <span className="block max-w-xs text-xs text-mute">{t(`systemValues.hint_${k}`, { min: it.min, max: it.max, def: Array.isArray(it.default) ? it.default.join(", ") : String(it.default), min_items: it.min_items, max_items: it.max_items })}</span>
              <FieldErr errs={errs} path={`/values/${it.key}`} />
            </label>
          );
        })}
      </div>
      {bad && <p role="alert" className="text-xs text-lateInk" data-testid={`sv-${group}-invalid`}>{t("systemValues.invalid")}</p>}
      {s.updated_by && <p className="text-xs text-mute">{t("tstd.settings_updated", { name: s.updated_by.display_name, at: s.updated_at ?? "" })}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid={`sv-${group}-save`} disabled={!dirty || bad} onClick={() => setOpen(true)}>{t("common.save")}</button>
        <button type="button" className="btn" data-testid={`sv-${group}-discard`} disabled={!dirty} onClick={reset}>{t("common.cancel")}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={dirty && !bad} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => submit(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`sv-${group}-dialog`} title={t(`systemValues.group_${group}`)} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => submit(reason, (ok) => { if (ok) setOpen(false); })} />
      )}
    </section>
  );
}

/**
 * Settings, Data, System values (contract 0.15.2785; 0.15.9615 adds the system group and the string kind): values the database already reads from the settings table and no screen edited. Each group is a card with its own save,
 * reason, If-Match and audit row. The defaults are the values in force before, so nothing changes until a value is saved. Security keys are not here.
 */
export function SystemValues() {
  return (
    <div className="space-y-4" data-testid="page-system-values">
      {SYSTEM_VALUE_GROUPS.map((g) => <Group key={g} group={g} />)}
    </div>
  );
}
