import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useRecordLinks } from "@/api/linkTypes";

/** FR-3 (0.15.1091): the semantic links of one record (blocks, is blocked by, duplicates, relates) as chips on its page. A blocked record shows
 *  the red "Blocked by" chip; every chip opens the other record. Declared register links keep the Related records panel; this is only the manual types. */
const KIND_KEY: Record<string, string> = { blocks: "blocks", is_blocked_by: "blocked", duplicates: "duplicates", relates: "relates" };

export function RecordLinkChips({ kind, id }: { kind: string; id: string }) {
  const { t } = useTranslation();
  const q = useRecordLinks(kind, id);
  const items = (q.data?.items ?? []).filter((l) => l.link_type in KIND_KEY);
  if (!q.data || (items.length === 0 && !q.data.hidden)) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="record-link-chips">
      <span className="text-xs text-mute">{t("reclinks.title")}:</span>
      {items.map((l) => {
        const label = `${t(`reclinks.${KIND_KEY[l.link_type]}`)}: ${l.label ?? l.id.slice(0, 8)}`;
        const cls = l.link_type === "blocks" || l.link_type === "is_blocked_by" ? "chip bg-lateInk/10 text-lateInk" : "chip";
        return l.href ? (
          <Link key={`${l.link_type}:${l.direction}:${l.id}`} className={cls} data-testid={`reclink-${l.link_type}`} to={l.href}>
            {label}
          </Link>
        ) : (
          <span key={`${l.link_type}:${l.direction}:${l.id}`} className={cls} data-testid={`reclink-${l.link_type}`}>
            {label}
          </span>
        );
      })}
      {q.data.hidden > 0 && <span className="text-xs text-mute">{t("reclinks.hidden", { count: q.data.hidden })}</span>}
    </div>
  );
}
