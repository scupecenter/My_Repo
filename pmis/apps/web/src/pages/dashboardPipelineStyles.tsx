import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { PipelineNode } from "@/api/types";
import { categoryToken } from "@/lib/siteMap";
import "./dashboardPipelineFlow.css";

/**
 * DB-M: the styles of the one Pipeline card. Rings (A) and Track (B) are the existing Pipeline component; List, Flow and Funnel are added here.
 * The style in force is the System Admin's setting (A or B), a person can preview any style, and a phone starts on List. Read only: every style
 * shows the figures the card already has (`stats`, `label`) and opens the same site list on click.
 */
export type PipeStyle = "A" | "B" | "list" | "flow" | "funnel";
export const PIPE_STYLES: readonly PipeStyle[] = ["A", "B", "flow", "list", "funnel"];

/** The style shown: a preview wins, then List on a phone, then the setting in force. */
export function effectivePipeStyle(preview: PipeStyle | null, setting: "A" | "B", phone: boolean): PipeStyle {
  return preview ?? (phone ? "list" : setting);
}

/** True on a phone-width screen (the phone layout of the app starts below 640 px). */
export function isPhoneWidth(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(max-width: 639px)").matches;
}

type Props = {
  nodes: PipelineNode[];
  onSelect?: (code: string) => void;
  stats?: (m: PipelineNode) => ReactNode;
  label?: (m: PipelineNode) => string;
  lateShare?: (m: PipelineNode) => number | null;
};

const SIGN: Record<string, string> = { done: "✓", current: "●", late: "!", planned: "○", na: "–", locked: "○", awaiting_confirmation: "●" };
const FILL: Record<string, string> = { done: "bg-done", current: "bg-open", late: "bg-late", awaiting_confirmation: "bg-open" };

/** List: one row per milestone, with its progress bar and the same figures. Best on a narrow screen. */
export function PipelineList({ nodes, onSelect, stats, label }: Props) {
  const { t, i18n } = useTranslation();
  const ms = nodes.filter((n) => n.kind === "milestone");
  return (
    <ol className="divide-y divide-line" data-testid="pipeline" data-variant="list">
      {ms.map((m) => {
        const name = i18n.language === "ar" && m.name_ar ? m.name_ar : m.name_en;
        const p = Math.max(0, Math.min(1, m.progress ?? 0));
        return (
          <li key={m.code}>
            <button
              type="button"
              className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 text-start"
              data-testid={`pipe-node-${m.code}`}
              data-state={m.state}
              title={label ? label(m) : undefined}
              onClick={() => onSelect?.(m.code)}
            >
              <span aria-hidden="true" className={m.state === "late" ? "font-bold text-lateInk" : m.state === "done" ? "text-doneInk" : "text-mute"}>
                {SIGN[m.state] ?? "○"}
              </span>
              <span className="min-w-0 flex-1 truncate font-semibold">{name}</span>
              <span className="tnum w-12 text-end">{m.state === "na" ? "–" : `${Math.round(p * 100)}%`}</span>
              <span className="h-2 w-24 overflow-hidden rounded-full bg-lockBg" aria-hidden="true">
                {m.state !== "na" && <i className={`block h-full ${FILL[m.state] ?? "bg-lock"}`} style={{ width: `${p * 100}%` }} />}
              </span>
              <span className="w-full text-xs text-mute sm:w-auto">
                {t(`pipe.${m.state}`)} {stats ? stats(m) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Strictly over 20%, not a late-state shortcut. Missing counts never imply zero. */
export function flowPulses(share: number | null | undefined): boolean {
  return share != null && Number.isFinite(share) && share > 0.2;
}

/** Flow: stage-colour nodes and travelling connector dots, using the map colour vocabulary. */
export function PipelineFlow({ nodes, onSelect, stats, label, lateShare }: Props) {
  const { t, i18n } = useTranslation();
  const ms = nodes.filter((n) => n.kind === "milestone");
  const rtl = i18n.language === "ar";
  return (
    <div className="pipeline-flow overflow-x-auto p-3" data-testid="pipeline" data-variant="flow" dir={rtl ? "rtl" : "ltr"}>
      <p className="mb-3 text-xs text-mute">{t("dash.pipeline.flow_hint")}</p>
      <ol className="flex min-w-[640px] items-stretch gap-2">
        {ms.map((m, i) => {
          const name = rtl && m.name_ar ? m.name_ar : m.name_en;
          const p = Math.max(0, Math.min(1, m.progress ?? 0));
          return (
            <li key={m.code} className="flex min-w-[160px] flex-1 items-stretch gap-2" style={{ "--flow-stage": `var(--${categoryToken(`ms:${m.code}`, [], ms.map((x) => ({ code: x.code })) as Parameters<typeof categoryToken>[2])})` } as CSSProperties}>
              <button
                type="button"
                className="pipeline-flow-node min-w-0 flex-1 rounded-xl border p-3 text-start"
                data-pulse={flowPulses(lateShare?.(m))}
                data-testid={`pipe-node-${m.code}`}
                data-state={m.state}
                title={label ? label(m) : undefined}
                onClick={() => onSelect?.(m.code)}
              >
                <div className="flex items-center gap-1 text-xs">
                  <span aria-hidden="true">{SIGN[m.state] ?? "○"}</span>
                  <span className="truncate font-semibold">{name}</span>
                </div>
                <div className="tnum text-lg font-bold">{m.state === "na" ? "–" : `${Math.round(p * 100)}%`}</div>
                <div className="text-xs text-mute">{t(`pipe.${m.state}`)}</div>
                <div className="text-xs">{stats ? stats(m) : null}</div>
              </button>
              {i < ms.length - 1 && (
                <span aria-hidden="true" className="pipeline-flow-link self-center"><i /></span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
