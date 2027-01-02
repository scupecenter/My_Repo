import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/**
 * One owner for the RAG-threshold settings screens (jscpd wave 3):
 * ProgressRag and RagThresholds keep their own catalogue, grouping and
 * direction check; the draft rows, the green/amber inputs and the
 * guarded save (UnsavedGuard + reason dialog + audit toast) live here.
 */
interface RagRow {
  enabled: boolean;
  green: string;
  amber: string;
}
type RagDraft = Record<string, RagRow>;
export interface RagItem {
  code: string;
  enabled: boolean;
  green: number;
  amber: number;
  default_green: number;
  default_amber: number;
}

export const ragNum = (s: string) => (s.trim() === "" ? Number.NaN : Number(s));

export function useRagDraft(items: RagItem[]) {
  const [draft, setDraft] = useState<RagDraft | null>(null);
  const base: RagDraft = Object.fromEntries(
    items.map((i) => [i.code, { enabled: i.enabled, green: String(i.green), amber: String(i.amber) }]),
  );
  const cur = draft ?? base;
  const changed = items.some((i) => {
    const r = cur[i.code]!;
    return r.enabled !== i.enabled || ragNum(r.green) !== i.green || ragNum(r.amber) !== i.amber;
  });
  const patch = (code: string, p: Partial<RagRow>) => setDraft({ ...cur, [code]: { ...cur[code]!, ...p } });
  const bodyItems = () =>
    Object.fromEntries(
      items.map((i) => [i.code, { enabled: cur[i.code]!.enabled, green: ragNum(cur[i.code]!.green), amber: ragNum(cur[i.code]!.amber) }]),
    );
  return { draft, setDraft, cur, changed, patch, bodyItems };
}

export function RagRowInputs(props: {
  prefix: string;
  i18nPrefix: string;
  item: RagItem;
  row: RagRow;
  err: string | null;
  patch: (code: string, p: Partial<RagRow>) => void;
}) {
  const { t } = useTranslation();
  const { prefix, i18nPrefix, item: i, row: r, err, patch } = props;
  return (
    <>
      <label className="text-sm">
        {t(`${i18nPrefix}.green`)}
        <input
          className="input ms-1 w-24"
          inputMode="decimal"
          data-testid={`${prefix}-green-${i.code}`}
          value={r.green}
          onChange={(e) => patch(i.code, { green: e.target.value })}
        />
      </label>
      <label className="text-sm">
        {t(`${i18nPrefix}.amber`)}
        <input
          className="input ms-1 w-24"
          inputMode="decimal"
          data-testid={`${prefix}-amber-${i.code}`}
          value={r.amber}
          onChange={(e) => patch(i.code, { amber: e.target.value })}
        />
      </label>
      <button
        type="button"
        className="btn"
        data-testid={`${prefix}-suggest-${i.code}`}
        onClick={() => patch(i.code, { green: String(i.default_green), amber: String(i.default_amber) })}
      >
        {t(`${i18nPrefix}.suggest`, { green: i.default_green, amber: i.default_amber })}
      </button>
      {err && (
        <span className="text-xs text-lateInk" role="alert" data-testid={`${prefix}-error-${i.code}`}>
          {err}
        </span>
      )}
    </>
  );
}

export function RagSaveBar<B>(props: {
  prefix: string;
  title: string;
  version: number;
  canSave: boolean;
  suiSave?: boolean;
  body: (reason: string) => B;
  mutate: (vars: { version: number; body: B }, opts: { onSuccess: () => void; onError?: () => void }) => void;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  return (
    <>
      <UnsavedGuard
        scope="settings"
        dirty={props.canSave}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            props.mutate(
              { version: props.version, body: props.body(reason) },
              {
                onSuccess: () => {
                  props.onSaved();
                  res(true);
                },
                onError: () => res(false),
              },
            ),
          )
        }
      />
      <button type="button"
        className="btn btn-accent"
        data-testid={`${props.prefix}-save`}
        {...(props.suiSave ? { "data-sui-save": "" } : {})}
        disabled={!props.canSave}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid={`${props.prefix}-dialog`}
          title={props.title}
          busy={props.isPending}
          error={props.isError ? errText(props.error, t) : null}
          onSubmit={(reason) =>
            props.mutate(
              { version: props.version, body: props.body(reason) },
              {
                onSuccess: () => {
                  toast(t("settings.audited"));
                  setOpen(false);
                  props.onSaved();
                },
              },
            )
          }
        />
      )}
    </>
  );
}
