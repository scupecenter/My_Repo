import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRedirectListValue } from "@/api/lists";
import type { ListCatalogue, ListValueRedirectResult } from "@/api/types";
import { errText } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

/**
 * C9: a value that records use is never deleted. This panel retires one value and, in the same step, sends the open versions of the records that hold it
 * to another value of the list. It shows a preview first (counts only); the real step needs the reason and the apply button.
 */
export function ListValueRedirect({ list }: { list: ListCatalogue }) {
  const { t } = useTranslation();
  const toast = useToast();
  const redirect = useRedirectListValue();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<ListValueRedirectResult | null>(null);
  const active = list.values.filter((v) => v.is_active);
  const src = active.find((v) => v.id === from);
  const ready = !!src && !!to && to !== from && reason.trim().length >= 3;
  const run = (apply: boolean) => {
    if (!src || !ready) return;
    redirect.mutate(
      { code: list.code, id: src.id, version: src.version, to, reason: reason.trim(), apply },
      {
        onSuccess: (r) => {
          if (r.applied) {
            toast(t("lists.redirect_done", { from: r.from, to: r.to, records: r.records }));
            setPreview(null);
            setFrom("");
            setTo("");
            setReason("");
          } else setPreview(r);
        },
      },
    );
  };
  const label = (id: string) => {
    const v = list.values.find((x) => x.id === id);
    return v ? `${v.code} (${v.label_en})` : id;
  };
  return (
    <div className="card space-y-2 p-4" data-testid="lists-redirect">
      <h4 className="font-semibold">{t("lists.redirect_title")}</h4>
      <p className="text-xs text-mute">{t("lists.redirect_hint")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="input max-w-64"
          data-testid="lists-redirect-from"
          aria-label={t("lists.redirect_from")}
          value={from}
          onChange={(e) => { setFrom(e.target.value); setPreview(null); }}
        >
          <option value="">{t("lists.redirect_from")}</option>
          {active.map((v) => (
            <option key={v.id} value={v.id}>{label(v.id)}</option>
          ))}
        </select>
        <select
          className="input max-w-64"
          data-testid="lists-redirect-to"
          aria-label={t("lists.redirect_to")}
          value={to}
          onChange={(e) => { setTo(e.target.value); setPreview(null); }}
        >
          <option value="">{t("lists.redirect_to")}</option>
          {active.filter((v) => v.id !== from).map((v) => (
            <option key={v.id} value={v.id}>{label(v.id)}</option>
          ))}
        </select>
        <input
          className="input max-w-64"
          data-testid="lists-redirect-reason"
          aria-label={t("lists.reason_short")}
          placeholder={t("lists.reason_short")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <button type="button" className="btn" data-testid="lists-redirect-preview" disabled={!ready || redirect.isPending} onClick={() => run(false)}>
          {t("lists.redirect_preview")}
        </button>
        <button type="button" className="btn btn-accent" data-testid="lists-redirect-apply" disabled={!ready || !preview || redirect.isPending} onClick={() => run(true)}>
          {t("lists.redirect_apply")}
        </button>
      </div>
      {preview && (
        <div className="space-y-1 text-sm" data-testid="lists-redirect-result">
          <p>{t("lists.redirect_counts", { records: preview.records, history: preview.history_records })}</p>
          {preview.fields.length > 0 && (
            <ul className="list-disc ps-5 text-xs">
              {preview.fields.map((f) => (
                <li key={`${f.register_key}.${f.field}`}>{t("lists.redirect_field", { register: f.register_key, field: f.field, count: f.records })}</li>
              ))}
            </ul>
          )}
          {preview.not_rewritten.length > 0 && <p className="text-xs text-mute" data-testid="lists-redirect-left">{t("lists.redirect_left")}</p>}
        </div>
      )}
      {redirect.isError && (
        <p role="alert" className="text-xs text-lateInk" data-testid="lists-redirect-error">
          {errText(redirect.error, t)}
        </p>
      )}
    </div>
  );
}
