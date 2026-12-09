import { useTranslation } from "react-i18next";
import { WHERE_USED } from "./settingsWhereUsed";

/**
 * E2 (batch 5, spec docs/spec/9541-e2-setting-change-preview-search-coverage.md): the preview of what a setting change does. A settings screen
 * passes the value as saved and the value about to be saved; the panel lists the fields that change (before -> after), the text of
 * "where is this used" (the screens, reports and rules the change touches), and when the change takes effect. Read only, it saves nothing.
 */

export interface ChangeEntry { path: string; from: unknown; to: unknown }

/** One short line for a value: numbers, booleans and nulls plain, strings quoted, objects as JSON, capped at 60 characters. */
export const showValue = (v: unknown): string => {
  const s = typeof v === "string" ? JSON.stringify(v) : v === undefined ? "—" : JSON.stringify(v);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The leaf fields that differ between two values, deepest first, at most `max` entries (0.15.9541). */
export function diffEntries(before: unknown, after: unknown, max = 20): ChangeEntry[] {
  const out: ChangeEntry[] = [];
  const walk = (a: unknown, b: unknown, path: string) => {
    if (out.length >= max) return;
    if (isObj(a) && isObj(b)) {
      for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) walk(a[k], b[k], path ? `${path}.${k}` : k);
    } else if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ path: path || "(value)", from: a, to: b });
  };
  walk(before, after, "");
  return out;
}

/** When a change takes effect, for the sections whose effect is not immediate; the default is "as soon as it is saved". */
const WHEN: Readonly<Record<string, { en: string; ar: string }>> = {
  'data/schedules': { en: 'The new hour applies from the next nightly run; a run already started keeps the old one.', ar: 'يسري الموعد الجديد من التشغيل الليلي التالي؛ التشغيل الذي بدأ يبقى على القديم.' },
  'documents/search': { en: 'Files already indexed keep their text; new and changed files follow the new rule when the index job next runs.', ar: 'الملفات المفهرسة تبقى على نصها؛ الملفات الجديدة والمعدلة تتبع القاعدة الجديدة عند تشغيل مهمة الفهرسة التالية.' },
  'alerts/expiry': { en: 'The expiry alerts follow the new lead days from their next run.', ar: 'تتبع تنبيهات الانتهاء أيام التنبيه الجديدة من تشغيلها التالي.' },
};

/** The preview panel: nothing renders while the draft equals the saved value. */
export function SettingChangePreview({ id, before, after, testid }: { id: string; before: unknown; after: unknown; testid?: string }) {
  const { t, i18n } = useTranslation();
  const entries = diffEntries(before, after);
  if (entries.length === 0) return null;
  const ar = i18n.language === "ar";
  const used = WHERE_USED[id];
  const when = WHEN[id];
  const tid = testid ?? `change-preview-${id.replace("/", "-")}`;
  return (
    <div className="rounded-md border border-line bg-accentSoft/40 p-2 text-sm" data-testid={tid}>
      <p className="font-semibold">{t("settingsPreview.title", { count: entries.length })}</p>
      <ul className="mt-1 space-y-0.5">
        {entries.map((e) => (
          <li key={e.path} data-testid={`${tid}-row-${e.path}`}>
            <span className="font-semibold">{e.path}</span>: <span className="text-mute line-through">{showValue(e.from)}</span>{" -> "}<span>{showValue(e.to)}</span>
          </li>
        ))}
      </ul>
      {used && <p className="mt-1 text-mute" data-testid={`${tid}-used`}>{ar ? used.ar : used.en}</p>}
      <p className="mt-1 text-mute" data-testid={`${tid}-when`}>{when ? (ar ? when.ar : when.en) : t("settingsPreview.when_default")}</p>
    </div>
  );
}
