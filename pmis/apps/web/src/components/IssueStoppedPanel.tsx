import { OctagonAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useIssueStoppedRows } from "@/api/settings";

const SHOWN = 50;

/**
 * The derived "stopped at" rows on the Issues register (contract 0.15.87, uplink cause 0.15.4991): one line per in-delivery site that is held by a late or
 * blocked task or by an uplink site that is not On-Air. Computed from the live data and never stored, so there is nothing to edit here; a line closes by
 * itself when its cause is gone. Read only. Hidden when there is none or the caller has no right to read it.
 */
export function IssueStoppedPanel() {
  const { t } = useTranslation();
  const q = useIssueStoppedRows();
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  const up = q.data?.counts.uplink_not_ready ?? 0;
  return (
    <details className="card mb-3 p-3" data-testid="issue-stopped">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-bold">
        <OctagonAlert size={16} aria-hidden="true" />
        {t("issueStopped.title", { count: items.length })}
        {up > 0 && <span className="chip bg-waitBg text-waitInk" data-testid="issue-stopped-uplink-count">{t("issueStopped.uplink_count", { count: up })}</span>}
      </summary>
      <p className="mt-2 text-xs text-mute">{t("issueStopped.note")}</p>
      <ul className="mt-2 space-y-1 text-sm">
        {items.slice(0, SHOWN).map((r) => (
          <li key={r.site_code} className="flex flex-wrap items-center gap-2" data-testid={`issue-stopped-${r.site_code}`}>
            {r.site_id ? <Link className="mono font-semibold text-link" to={`/sites/${r.site_id}`}>{r.site_code}</Link> : <span className="mono font-semibold">{r.site_code}</span>}
            <span>{t(`issueStopped.why_${r.why}`)}{r.task_code ? ` (${r.task_code})` : ""}</span>
            {r.uplink_not_ready && <span className="chip bg-waitBg text-waitInk" data-testid={`issue-stopped-uplink-${r.site_code}`}>{t("issueStopped.uplink_of", { site: r.uplink_site_code })}</span>}
            <span className="text-mute">{r.category}{r.blocker_reason ? ` / ${r.blocker_reason}` : ""}</span>
          </li>
        ))}
      </ul>
      {items.length > SHOWN && <p className="mt-1 text-xs text-mute">{t("issueStopped.more", { count: items.length - SHOWN })}</p>}
    </details>
  );
}
