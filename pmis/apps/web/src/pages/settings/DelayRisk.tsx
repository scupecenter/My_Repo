import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDelayRisk, useSetDelayRisk, type DelayRiskInput } from "@/api/delayRisk";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

interface RuleRow {
  enabled: boolean;
  weight: string;
  days: string;
  full_at: string;
}
interface Draft {
  enabled: boolean;
  amber_from: string;
  red_from: string;
  rules: Record<string, RuleRow>;
}

/**
 * Settings, Dashboard, predictive delay risk (N-137, contract 0.15.1700). The switch is off by default: nothing is computed and no column, card or notification
 * appears until it is turned on and saved. Four rules with weight, window and the count that gives the full weight, and the amber and red limits.
 */
export function DelayRisk() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useDelayRisk();
  const set = useSetDelayRisk();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="delay-risk-loading" />
      </fieldset>
    );
  const d = q.data;
  const base: Draft = {
    enabled: d.enabled,
    amber_from: String(d.amber_from),
    red_from: String(d.red_from),
    rules: Object.fromEntries(
      d.rules.map((r) => [r.code, { enabled: r.enabled, weight: String(r.weight), days: String(r.days), full_at: String(r.full_at) }]),
    ),
  };
  const cur = draft ?? base;
  const num = (s: string) => (s.trim() === "" ? NaN : Number(s));
  const whole = (s: string, lo: number, hi: number) => {
    const n = num(s);
    return Number.isInteger(n) && n >= lo && n <= hi;
  };
  const ruleError = (code: string): string | null => {
    const def = d.rules.find((r) => r.code === code)!;
    const r = cur.rules[code]!;
    if (!whole(r.weight, 0, 100)) return t("delayRisk.err_weight");
    if (!whole(r.days, def.days_min, def.days_max)) return t("delayRisk.err_days", { min: def.days_min, max: def.days_max });
    if (!whole(r.full_at, 1, 1000)) return t("delayRisk.err_full");
    return null;
  };
  const bandError =
    whole(cur.amber_from, 1, 99) && whole(cur.red_from, 2, 100) && num(cur.amber_from) < num(cur.red_from) ? null : t("delayRisk.err_band");
  const invalid = bandError !== null || d.rules.some((r) => ruleError(r.code) !== null);
  const changed =
    cur.enabled !== base.enabled ||
    cur.amber_from !== base.amber_from ||
    cur.red_from !== base.red_from ||
    d.rules.some((r) => JSON.stringify(cur.rules[r.code]) !== JSON.stringify(base.rules[r.code]));
  const body = (reason: string) =>
    ({
      reason,
      enabled: cur.enabled,
      amber_from: num(cur.amber_from),
      red_from: num(cur.red_from),
      rules: Object.fromEntries(
        d.rules.map((r) => {
          const x = cur.rules[r.code]!;
          return [r.code, { enabled: x.enabled, weight: num(x.weight), days: num(x.days), full_at: num(x.full_at) }];
        }),
      ),
    }) as DelayRiskInput & { reason: string };
  const patch = (code: string, p: Partial<RuleRow>) =>
    setDraft({ ...cur, rules: { ...cur.rules, [code]: { ...cur.rules[code]!, ...p } } });
  const label = (i: { label_en: string; label_ar: string }) => (i18n.language.startsWith("ar") ? i.label_ar : i.label_en);
  const save = (reason: string, done: () => void, fail?: () => void) =>
    set.mutate({ version: d.version, body: body(reason) }, { onSuccess: done, onError: fail });
  return (
    <fieldset className="space-y-3 rounded-md border border-line p-3" data-testid="delay-risk">
      <legend className="px-1 text-sm font-semibold">{t("delayRisk.title")}</legend>
      <p className="text-xs text-mute">{t("delayRisk.note")}</p>
      <p className="mono text-xs text-mute" data-testid="delay-risk-version">
        {t("scopeMatch.version", { version: d.version })}
      </p>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={cur.enabled}
          data-testid="delay-risk-enabled"
          onChange={(e) => setDraft({ ...cur, enabled: e.target.checked })}
        />
        {t("delayRisk.enabled")}
      </label>
      <ul className="grid gap-3 sm:grid-cols-2">
        {d.rules.map((r) => {
          const x = cur.rules[r.code]!;
          const err = ruleError(r.code);
          return (
            <li key={r.code} className="space-y-2 rounded-md border border-line p-3" data-testid={`delay-risk-rule-${r.code}`}>
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={x.enabled}
                  aria-label={`${t("delayRisk.rule_on")}: ${label(r)}`}
                  data-testid={`delay-risk-on-${r.code}`}
                  onChange={(e) => patch(r.code, { enabled: e.target.checked })}
                />
                {label(r)}
              </label>
              <p className="text-xs text-mute">{t(`delayRisk.help.${r.code}`)}</p>
              <div className="flex flex-wrap gap-3">
                {(["weight", "days", "full_at"] as const).map((f) => (
                  <label key={f} className="text-sm">
                    {t(`delayRisk.f_${f}`)}
                    <input
                      className="input ms-1 w-20"
                      inputMode="numeric"
                      data-testid={`delay-risk-${f}-${r.code}`}
                      value={x[f]}
                      onChange={(e) => patch(r.code, { [f]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
              {err && (
                <span className="text-xs text-lateInk" role="alert" data-testid={`delay-risk-error-${r.code}`}>
                  {err}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm">
          {t("delayRisk.amber_from")}
          <input
            className="input ms-1 w-20"
            inputMode="numeric"
            data-testid="delay-risk-amber"
            value={cur.amber_from}
            onChange={(e) => setDraft({ ...cur, amber_from: e.target.value })}
          />
        </label>
        <label className="text-sm">
          {t("delayRisk.red_from")}
          <input
            className="input ms-1 w-20"
            inputMode="numeric"
            data-testid="delay-risk-red"
            value={cur.red_from}
            onChange={(e) => setDraft({ ...cur, red_from: e.target.value })}
          />
        </label>
        {bandError && (
          <span className="text-xs text-lateInk" role="alert" data-testid="delay-risk-error-band">
            {bandError}
          </span>
        )}
      </div>
      <UnsavedGuard
        scope="settings"
        dirty={draft !== null && changed && !invalid}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            save(
              reason,
              () => {
                setDraft(null);
                res(true);
              },
              () => res(false),
            ),
          )
        }
      />
      <button
        className="btn btn-accent"
        data-testid="delay-risk-save"
        disabled={draft === null || !changed || invalid}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="delay-risk-dialog"
          title={t("delayRisk.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            save(reason, () => {
              toast(t("settings.audited"));
              setOpen(false);
              setDraft(null);
            })
          }
        />
      )}
    </fieldset>
  );
}
