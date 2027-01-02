import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { Select } from '@/components/ui/Select';

/**
 * One owner for the versioned single-select dashboard settings
 * (jscpd wave 3): curve source, forecast method/window and snapshot
 * weekday keep their own query, options and body field; the guarded
 * save (UnsavedGuard + reason dialog + audit toast) lives here.
 * testids and i18n keys are the caller's, unchanged.
 */
export function VersionedSelectSetting<V extends string | number>(props: {
  prefix: string;
  i18nPrefix: string;
  fieldLabelKey: string;
  fieldTestidSuffix: string;
  loading: boolean;
  queries: Parameters<typeof QueryFallback>[0]["queries"];
  version: number | undefined;
  value: V;
  savedValue: V;
  options: readonly V[];
  optionLabel: (v: V) => string;
  parse: (raw: string) => V;
  body: (value: V, reason: string) => unknown;
  mutate: (vars: { version: number; body: never }, opts: { onSuccess: () => void; onError?: () => void }) => void;
  isPending: boolean;
  isError: boolean;
  error: unknown;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [draft, setDraft] = useState<V | null>(null);
  const [open, setOpen] = useState(false);
  if (props.loading || props.version === undefined)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={props.queries} testid={`${props.prefix}-loading`} />
      </fieldset>
    );
  const cur = draft ?? props.value;
  const changed = cur !== props.savedValue;
  const version = props.version;
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid={props.prefix}>
      <legend className="px-1 text-sm font-semibold">{t(`${props.i18nPrefix}.title`)}</legend>
      <p className="text-xs text-mute">{t(`${props.i18nPrefix}.note`)}</p>
      <p className="mono text-xs text-mute" data-testid={`${props.prefix}-version`}>
        {t("scopeMatch.version", { version })}
      </p>
      <label className="block text-sm">
        {t(props.fieldLabelKey)}
        <Select
          className="input mt-1 w-48"
          data-testid={`${props.prefix}-${props.fieldTestidSuffix}`}
          value={cur}
          onChange={(e) => setDraft(props.parse(e.target.value))}
        >
          {props.options.map((d) => (
            <option key={d} value={d}>
              {props.optionLabel(d)}
            </option>
          ))}
        </Select>
      </label>
      <UnsavedGuard
        scope="settings"
        dirty={draft !== null && changed}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            props.mutate(
              { version, body: props.body(cur, reason) as never },
              {
                onSuccess: () => {
                  setDraft(null);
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
        data-testid={`${props.prefix}-save`} data-sui-save=""
        disabled={draft === null || !changed}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid={`${props.prefix}-dialog`}
          title={t(`${props.i18nPrefix}.title`)}
          busy={props.isPending}
          error={props.isError ? errText(props.error, t) : null}
          onSubmit={(reason) =>
            props.mutate(
              { version, body: props.body(cur, reason) as never },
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
    </fieldset>
  );
}
