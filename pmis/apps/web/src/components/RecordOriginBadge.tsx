import { useTranslation } from "react-i18next";
import type { RegisterRecord } from "@/api/types";

/** LINK-02: provenance badge for a generated record (origin, never custom). */
export function RecordOriginBadge({ record }: { record: RegisterRecord }) {
  const { t } = useTranslation();
  const origin = (record.origin ?? {}) as Record<string, unknown>;
  const kind = origin.automation ? "automation" : origin.link_rule ? "link_rule" : origin.wh_auto ? "wh_auto" : null;
  if (!kind) return null;
  return (
    <span className="chip bg-card2 text-xs" data-testid={`record-origin-${record.id}`}>
      {t(`automationFlows.origin_${kind}`)}
    </span>
  );
}
