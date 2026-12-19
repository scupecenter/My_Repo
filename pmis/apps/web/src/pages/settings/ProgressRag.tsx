import { useTranslation } from "react-i18next";
import { useProgressRag, useSetProgressRag } from "@/api/dashboardSettings";
import { QueryFallback } from "@/components/States";
import { Switch } from '@/components/ui';
import { RagRowInputs, RagSaveBar, ragNum, useRagDraft } from "./RagSettingsShell";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { PlainInput } from '@/components/fieldTypeLibrary';

interface Row {
  enabled: boolean;
  green: string;
  amber: string;
}
type Draft = Record<string, Row>;

/**
 * Settings, Dashboard, colours of the progress figures (contract 0.15.432, settings review gap 5): green and amber for the SPI, the progress against plan (points) and the
 * weekly velocity of the progress curve (points per week). Higher is better. Nothing is coloured until a row is turned on and saved, so nothing changes on deploy; the
 * suggested numbers are shown for each row and are not stored until saved. Own save, reason and audit row.
 */
export function ProgressRag() {
  const { t, i18n } = useTranslation();
  const q = useProgressRag();
  const set = useSetProgressRag();
  const { draft, setDraft, cur, changed, patch, bodyItems } = useRagDraft(q.data?.items ?? []);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="progress-rag-loading" />
      </fieldset>
    );
  const items = q.data.items;
  const num = ragNum;
  const errorOf = (code: string): string | null => {
    const it = items.find((i) => i.code === code)!;
    const r = cur[code]!;
    const g = num(r.green);
    const a = num(r.amber);
    if (Number.isNaN(g) || Number.isNaN(a) || g < it.min || g > it.max || a < it.min || a > it.max)
      return t("progressRag.range", { min: it.min, max: it.max });
    if (g < a) return t("progressRag.order");
    return null;
  };
  const invalid = items.some((i) => errorOf(i.code) !== null);
  const body = (reason: string) => ({ reason, items: bodyItems() as never });
  const label = (i: { label_en: string; label_ar: string }) => (i18n.language.startsWith("ar") ? i.label_ar : i.label_en);
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="progress-rag">
      <legend className="px-1 text-sm font-semibold">{t("progressRag.title")}</legend>
      <p className="text-xs text-mute">{t("progressRag.note")}</p>
      <p className="mono text-xs text-mute" data-testid="progress-rag-version">
        {t("scopeMatch.version", { version: q.data.version })}
      </p>
      <ul className="space-y-2">
        {items.map((i) => {
          const r = cur[i.code]!;
          const err = errorOf(i.code);
          return (
            <li key={i.code} className="flex flex-wrap items-center gap-3" data-testid={`progress-rag-row-${i.code}`}>
              <Switch label={label(i)} checked={r.enabled} aria-label={`${t("progressRag.enabled")}: ${label(i)}`} data-testid={`progress-rag-on-${i.code}`} onChange={(e) => patch(i.code, { enabled: e.target.checked })} />
              <RagRowInputs prefix="progress-rag" i18nPrefix="progressRag" item={i} row={r} err={err} patch={patch} />
              <label className="flex min-w-60 items-center gap-2 text-sm">
                <PlainInput type="yes_no" code="field" value={(r.enabled) ? 'true' : ''} onChange={(nv) => patch(i.code, { enabled: (nv === 'true') })} extra={{ 'aria-label': `${t("progressRag.enabled")}: ${label(i)}`, testid: `progress-rag-on-${i.code}` }} />
                {label(i)}
              </label>
              <label className="text-sm">
                {t("progressRag.green")}
                <PlainInput type="text" code="field" value={r.green} onChange={(nv) => patch(i.code, { green: nv })} extra={{ className: "input ms-1 w-24", inputMode: "decimal", testid: `progress-rag-green-${i.code}` }} />
              </label>
              <label className="text-sm">
                {t("progressRag.amber")}
                <PlainInput type="text" code="field" value={r.amber} onChange={(nv) => patch(i.code, { amber: nv })} extra={{ className: "input ms-1 w-24", inputMode: "decimal", testid: `progress-rag-amber-${i.code}` }} />
              </label>
              <button
                type="button"
                className="btn"
                data-testid={`progress-rag-suggest-${i.code}`}
                onClick={() => patch(i.code, { green: String(i.default_green), amber: String(i.default_amber) })}
              >
                {t("progressRag.suggest", { green: i.default_green, amber: i.default_amber })}
              </button>
              {err && (
                <span className="text-xs text-lateInk" role="alert" data-testid={`progress-rag-error-${i.code}`}>
                  {err}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <RagSaveBar
        prefix="progress-rag"
        title={t("progressRag.title")}
        version={q.data.version}
        canSave={draft !== null && changed && !invalid}
        suiSave
        body={body}
        mutate={set.mutate}
        isPending={set.isPending}
        isError={set.isError}
        error={set.error}
        onSaved={() => setDraft(null)}
      />
    </fieldset>
  );
}
