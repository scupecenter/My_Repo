import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { DashboardOps } from "@/api/dashboard";
import { Card, MiniShare } from "./dashboardBits";
import { AgingRow } from "./dashboardOps";
import { NoAccess } from "./dashboardNoAccess";

type Ops = DashboardOps | undefined;
type Part = NonNullable<NonNullable<Ops>["gecol_hlc"]["gecol"]>;

/**
 * Item 4 (contract 0.15.201; owner approval 2026-11-26, dashboard proposals): GECOL power and HLC fiber readiness.
 * Per utility: the scoped sites, how many are done (powered / in service), the waiting ones aged since the request,
 * the in-scope sites with no record, and the headline waits (civilly ready but not electrified; installed but not in
 * service). Read only; each part links to its register and answers unavailable without its view right.
 */
export function UtilityPart({
  part,
  kind,
  testid,
}: {
  part: Part;
  kind: "gecol" | "hlc";
  testid: string;
}) {
  const { t } = useTranslation();
  if (!part.available) {
    return (
      <NoAccess testid={`${testid}-unavailable`} reason={t(`dash.ops.unavailable_${kind}`)} />
    );
  }
  return (
    <div data-testid={testid}>
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        <span className="chip border border-line" data-testid={`${testid}-in-scope`}>
          {t("dash.ops.in_scope")} <b className="ms-1 tnum">{part.in_scope ?? 0}</b>
        </span>
        <span className="chip border border-line" data-testid={`${testid}-done`}>
          {t(kind === "gecol" ? "dash.ops.powered" : "dash.ops.in_service")}{" "}
          <b className="ms-1 tnum">
            {(kind === "gecol" ? part.powered : part.in_service) ?? 0}
          </b>
        </span>
        <span className="chip border border-line" data-testid={`${testid}-no-record`}>
          {t("dash.ops.no_record")}{" "}
          <b className={`ms-1 tnum ${(part.no_record ?? 0) > 0 ? "text-waitInk" : ""}`}>
            {part.no_record ?? 0}
          </b>
        </span>
        <span className="chip border border-line" data-testid={`${testid}-headline`}>
          {t(kind === "gecol" ? "dash.ops.civil_ready_no_power" : "dash.ops.installed_not_in_service")}{" "}
          <b
            className={`ms-1 tnum ${
              ((kind === "gecol" ? part.civil_ready_no_power : part.installed_not_in_service) ?? 0) > 0
                ? "text-lateInk"
                : ""
            }`}
          >
            {(kind === "gecol" ? part.civil_ready_no_power : part.installed_not_in_service) ?? 0}
          </b>
        </span>
      </div>
      {part.waiting && (
        <AgingRow
          label={t(kind === "gecol" ? "dash.ops.waiting_power" : "dash.ops.waiting_fiber")}
          aging={part.waiting}
          testid={`${testid}-aging`}
        />
      )}
    </div>
  );
}

export function OpsReadinessCard({ ops }: { ops: Ops }) {
  const { t } = useTranslation();
  if (!ops)
    return (
      <p className="text-mute" role="status" data-testid="dash-readiness-loading">
        {t("common.loading")}
      </p>
    );
  const g = ops.gecol_hlc;
  // HLC Fiber has its own card (OpsHlcFiberCard); this card is the GECOL power readiness
  return (
    <Card
      title={t("dash.ops.readiness_title")}
      testid="dash-ops-readiness"
      className="xl:col-span-2 print:break-inside-avoid"
      aside={
        <Link to="/registers/gecol" className="text-sm text-accent underline">
          {t("dash.ops.open_gecol")}
        </Link>
      }
    >
      <p className="mb-3 text-sm text-mute">{t("dash.ops.readiness_hint")}</p>
      <h3 className="mb-2 text-sm font-semibold">{t("dash.ops.gecol_title")}</h3>
      <UtilityPart part={g.gecol} kind="gecol" testid="dash-gecol" />
    </Card>
  );
}

/**
 * HLC Fiber as its own card (owner request 2026-11-29): the same data as the HLC part of the follow-up sections (no new endpoint), shown like the other KPI
 * cards: sites in service out of the sites in scope with the percentage, then the waiting sites by age since the request (the HLC request date, else the
 * PR date of the linked procurement order), the sites with no record and the installed ones not yet in service. Read only; needs the HLC register view.
 */
export function OpsHlcFiberCard({ ops }: { ops: Ops }) {
  const { t } = useTranslation();
  if (!ops)
    return (
      <p className="text-mute" role="status" data-testid="dash-fiber-loading">
        {t("common.loading")}
      </p>
    );
  const h = ops.gecol_hlc.hlc;
  const total = h.in_scope ?? 0;
  const done = h.in_service ?? 0;
  const pct = total > 0 ? Math.round((done / total) * 100) : null;
  return (
    <Card
      title={t("dash.ops.fiber_title")}
      testid="dash-ops-fiber"
      className="print:break-inside-avoid"
      aside={
        <Link to="/registers/hlc" className="text-sm text-accent underline">
          {t("dash.ops.open_hlc")}
        </Link>
      }
    >
      <p className="mb-3 text-sm text-mute">{t("dash.ops.fiber_hint")}</p>
      {h.available && (
        <div className="mb-3" data-testid="dash-fiber-kpi">
          <div className="text-3xl font-bold tnum" title={t("dash.ops.fiber_done_hint")}>
            {done} <span className="text-lg font-normal text-mute">/ {total}</span>{" "}
            <span data-testid="dash-fiber-pct">{pct === null ? "–" : `${pct}%`}</span>
          </div>
          <div className="text-sm text-mute">{t("dash.ops.fiber_done_of")}</div>
          <MiniShare part={done} total={total} tone="bg-doneInk" />
        </div>
      )}
      <UtilityPart part={h} kind="hlc" testid="dash-hlc" />
    </Card>
  );
}
