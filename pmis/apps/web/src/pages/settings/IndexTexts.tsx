import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useIndexTexts, useSetIndexTexts } from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

const KEYS = ["spi.ahead", "spi.on", "spi.behind", "spi.explain", "cpi.ahead", "cpi.on", "cpi.behind", "cpi.explain", "score.green.label", "score.green.explain", "score.amber.label", "score.amber.explain", "score.red.label", "score.red.explain"] as const;

/** Both edges are numbers above 0 up to 10 and the lower edge is below the upper edge. */
export function edgesInvalid(lower: number, upper: number): boolean {
  return !Number.isFinite(lower) || !Number.isFinite(upper) || lower <= 0 || upper <= 0 || lower > 10 || upper > 10 || lower >= upper;
}

/**
 * Settings, Dashboard, SPI and CPI wording (contract 0.15.1051): the two band edges and the label and explanation texts of both indexes, English and Arabic.
 * An empty text means the built-in wording. The setting is `dashboard.index_texts`; own save, reason and audit row.
 */
export function IndexTexts() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useIndexTexts();
  const set = useSetIndexTexts();
  const [draft, setDraft] = useState<{ lower: string; upper: string; en: Record<string, string>; ar: Record<string, string> } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="index-texts-loading" />
      </fieldset>
    );
  const s = q.data;
  const cur = draft ?? { lower: String(s.lower), upper: String(s.upper), en: { ...s.texts_en }, ar: { ...s.texts_ar } };
  const lo = cur.lower === "" ? NaN : Number(cur.lower);
  const up = cur.upper === "" ? NaN : Number(cur.upper);
  const invalid = edgesInvalid(lo, up);
  const clean = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).filter(([, v]) => v.trim() !== "")) as Record<string, string>;
  const body = { lower: lo, upper: up, texts_en: clean(cur.en), texts_ar: clean(cur.ar) };
  const changed = JSON.stringify(body) !== JSON.stringify({ lower: s.lower, upper: s.upper, texts_en: s.texts_en, texts_ar: s.texts_ar });
  const edit = (lang: "en" | "ar", k: string, v: string) => setDraft({ ...cur, [lang]: { ...cur[lang], [k]: v } });
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="index-texts">
      <legend className="px-1 text-sm font-semibold">{t("indexTexts.title")}</legend>
      <p className="text-xs text-mute">{t("indexTexts.note")}</p>
      <p className="mono text-xs text-mute" data-testid="index-texts-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <div className="flex flex-wrap items-end gap-4">
        <label className="block text-sm">
          {t("indexTexts.lower")}
          <input type="number" step="0.01" className="input mt-1 w-28" data-testid="index-texts-lower" value={cur.lower} onChange={(e) => setDraft({ ...cur, lower: e.target.value })} />
        </label>
        <label className="block text-sm">
          {t("indexTexts.upper")}
          <input type="number" step="0.01" className="input mt-1 w-28" data-testid="index-texts-upper" value={cur.upper} onChange={(e) => setDraft({ ...cur, upper: e.target.value })} />
        </label>
      </div>
      {invalid && (
        <p className="text-sm text-lateInk" data-testid="index-texts-invalid">
          {t("indexTexts.invalid")}
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {(["en", "ar"] as const).map((lang) => (
          <div key={lang} className="space-y-2">
            <p className="text-xs font-semibold">{t(`indexTexts.lang_${lang}`)}</p>
            {KEYS.map((k) => (
              <label key={k} className="block text-xs text-mute">
                {t(`indexTexts.keys.${k}`)}
                <input
                  className="input mt-1 w-full"
                  dir={lang === "ar" ? "rtl" : "ltr"}
                  maxLength={200}
                  data-testid={`index-texts-${lang}-${k}`}
                  value={cur[lang][k] ?? ""}
                  placeholder={t(`dash.index.${k}`, { lng: lang })}
                  onChange={(e) => edit(lang, k, e.target.value)}
                />
              </label>
            ))}
          </div>
        ))}
      </div>
      <UnsavedGuard
        scope="settings"
        dirty={!!draft && changed && !invalid}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: s.version, body: { ...body, reason } },
              { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) },
            ),
          )
        }
      />
      <button className="btn btn-accent" data-testid="index-texts-save" disabled={!draft || !changed || invalid} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="index-texts-dialog"
          title={t("indexTexts.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: { ...body, reason } },
              { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } },
            )
          }
        />
      )}
    </fieldset>
  );
}
