import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRegisterLinkOptions } from "@/api/p4c";
import { useScopeFlags } from "@/api/scenario";
import {
  useSetWarrantyDefaultMonths,
  useWarrantyDefaultMonths,
  type WarrantyMonthsRow,
} from "@/api/warrantyMonths";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { PlainInput } from '@/components/fieldTypeLibrary';

/**
 * Settings, Registers, Contractors: the default warranty months by contractor and scope (contract 0.15.1366, GR-4, decision 4). The scope is a scope flag of Settings > Workflow;
 * the contractor a record of the Contractors register. The table only prefills the Months field of a new Warranty / DLP record: the person can still change it, and an empty
 * table prefills nothing. Own save, reason and audit row.
 */
export function WarrantyDefaultMonths() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWarrantyDefaultMonths();
  const flags = useScopeFlags();
  const contractors = useRegisterLinkOptions("warranty_dlp", "contractor_record_id", null, true);
  const set = useSetWarrantyDefaultMonths();
  const [draft, setDraft] = useState<WarrantyMonthsRow[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="wdm-loading" />
      </fieldset>
    );
  const s = q.data;
  const rows = draft ?? s.rows;
  const edit = (next: WarrantyMonthsRow[]) => setDraft(next);
  const patch = (i: number, p: Partial<WarrantyMonthsRow>) => edit(rows.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const scopeList = (flags.data?.flags ?? []).filter((f) => f.is_active);
  const people = Array.isArray(contractors.data) ? contractors.data : [];
  const keys = rows.map((r) => `${r.contractor ?? ""}|${r.scope ?? ""}`);
  const bad = (r: WarrantyMonthsRow, i: number) =>
    (!r.contractor && !r.scope) || !Number.isInteger(r.months) || r.months < 1 || r.months > 240 || keys.indexOf(keys[i]!) !== i;
  const invalid = rows.some(bad);
  const body = () => ({ rows });
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="wdm">
      <legend className="px-1 text-sm font-semibold">{t("warrantyMonths.title")}</legend>
      <p className="text-xs text-mute">{t("warrantyMonths.note")}</p>
      <p className="mono text-xs text-mute" data-testid="wdm-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      {rows.length === 0 && <p className="text-sm text-mute" data-testid="wdm-empty">{t("warrantyMonths.empty")}</p>}
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2" data-testid={`wdm-row-${i}`}>
          <select
            className="input w-56"
            title={t("warrantyMonths.contractor_hint")}
            aria-label={t("warrantyMonths.contractor")}
            data-testid={`wdm-contractor-${i}`}
            value={r.contractor ?? ""}
            onChange={(e) => patch(i, { contractor: e.target.value || null })}
          >
            <option value="">{t("warrantyMonths.any_contractor")}</option>
            {people.map((c) => (
              <option key={c.entity_id} value={c.entity_id}>{c.label}</option>
            ))}
            {r.contractor && !people.some((c) => c.entity_id === r.contractor) && <option value={r.contractor}>{r.contractor.slice(0, 8)}</option>}
          </select>
          <select
            className="input w-56"
            title={t("warrantyMonths.scope_hint")}
            aria-label={t("warrantyMonths.scope")}
            data-testid={`wdm-scope-${i}`}
            value={r.scope ?? ""}
            onChange={(e) => patch(i, { scope: e.target.value || null })}
          >
            <option value="">{t("warrantyMonths.any_scope")}</option>
            {scopeList.map((f) => (
              <option key={f.code} value={f.code}>{f.label_en}</option>
            ))}
            {r.scope && !scopeList.some((f) => f.code === r.scope) && <option value={r.scope}>{r.scope}</option>}
          </select>
          <input
            type="number"
            min={1}
            max={240}
            className="input w-24"
            title={t("warrantyMonths.months_hint")}
            aria-label={t("warrantyMonths.months")}
            aria-invalid={bad(r, i) || undefined}
            data-testid={`wdm-months-${i}`}
            value={Number.isFinite(r.months) ? r.months : ""}
            onChange={(e) => patch(i, { months: e.target.value === "" ? Number.NaN : Number(e.target.value) })}
          />
          <PlainInput type="number" code="field" value={String((Number.isFinite(r.months) ? r.months : "") ?? '')} onChange={(nv) => patch(i, { months: nv === "" ? NaN : Number(nv) })} extra={{ min: 1, max: 240, className: "input w-24", title: t("warrantyMonths.months_hint"), 'aria-label': t("warrantyMonths.months"), 'aria-invalid': bad(r, i) || undefined, testid: `wdm-months-${i}` }} />
          <button
            type="button"
            className="btn btn-ghost"
            title={t("warrantyMonths.remove_hint")}
            data-testid={`wdm-remove-${i}`}
            onClick={() => edit(rows.filter((_, k) => k !== i))}
          >
            {t("warrantyMonths.remove")}
          </button>
        </div>
      ))}
      <UnsavedGuard
        scope="settings"
        dirty={draft !== null && !invalid}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: s.version, body: { ...body(), reason } },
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
      {invalid && <p className="text-xs text-danger" data-testid="wdm-invalid">{t("warrantyMonths.invalid")}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          className="btn"
          title={t("warrantyMonths.add_hint")}
          data-testid="wdm-add"
          disabled={rows.length >= 200}
          onClick={() => edit([...rows, { contractor: null, scope: null, months: 12 }])}
        >
          {t("warrantyMonths.add")}
        </button>
        <button className="btn btn-accent" data-testid="wdm-save" disabled={draft === null || invalid} onClick={() => setOpen(true)}>
          {t("scopeMatch.save")}
        </button>
      </div>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="wdm-dialog"
          title={t("warrantyMonths.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: { ...body(), reason } },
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
