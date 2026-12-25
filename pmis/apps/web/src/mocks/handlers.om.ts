// MSW handlers for the O&M workspace (999727): switcher/role routing, the
// O&M dashboard counts, lifecycle transitions with the same gates as the
// database doors, steering escalation and QR check-in. The mock enables
// om.workspace so the surfaces can be exercised; the database ships it OFF.
import { http, HttpResponse } from "msw";
import { API_BASE } from "@/api/client";
import { guard, problem } from "./handlers";

const B = API_BASE;
const STAGES = ["IN_EXECUTION", "READINESS", "PAC", "HYPERCARE_DLP", "FAULT", "CUSTOMER_SITE", "FAC", "RETENTION"];
const sites = new Map<string, Record<string, unknown>>();

const view = () => ({
  enabled: true,
  workspaces: [
    { key: "portfolio", label_en: "Portfolio", label_ar: "المحفظة", route: "/portfolio" },
    { key: "delivery", label_en: "Delivery", label_ar: "التنفيذ", route: "/dashboard" },
    { key: "om", label_en: "O&M", label_ar: "التشغيل والصيانة", route: "/dashboard?workspace=om" },
  ],
  default_workspace: "delivery",
  external: false,
  ask: { visible: true, can_execute: false },
  dashboard: {
    stage_counts: Object.fromEntries(STAGES.map((s) => [
      s, [...sites.values()].filter((r) => r.stage === s).length,
    ])),
    site_hub_route: "/sites?layout=hub&scope=om",
    mobile_route: "/field",
    qr_route: "/qr",
    share_via_existing_share_links: true,
    customer_links_enabled: true,
  },
  settings: [{ key: "om.workspace", screen: "/settings/om-workspace", enabled: true }],
});

export const omHandlers = [
  http.get(`${B}/dashboard/om-workspace`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(view());
  }),
  http.post(`${B}/dashboard/om-workspace/transition`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as {
      site_id: string; to_stage: string; reason: string;
      payload?: Record<string, unknown>;
    };
    const cur = sites.get(b.site_id) ?? { site_id: b.site_id, stage: "IN_EXECUTION", version: 1 };
    const next = STAGES[STAGES.indexOf(String(cur.stage)) + 1];
    if (next !== b.to_stage) {
      return problem(422, "validation_failed", `illegal lifecycle step ${cur.stage} -> ${b.to_stage}`);
    }
    const p = b.payload ?? {};
    if (b.to_stage === "PAC" && p.spare_status !== "available" && p.spare_status !== "reserved") {
      return problem(422, "validation_failed", "PAC requires an available or reserved spare");
    }
    if (b.to_stage === "FAULT" && !p.fault_ref) {
      return problem(422, "validation_failed", "FAULT requires fault_ref");
    }
    if (b.to_stage === "CUSTOMER_SITE" && (!p.customer_site_ref || !p.sub_wo_ref)) {
      return problem(422, "validation_failed", "CUSTOMER_SITE requires customer_site_ref and sub_wo_ref (Sub-WO)");
    }
    if (b.to_stage === "FAC" && !p.evidence_ref) {
      return problem(422, "validation_failed", "FAC requires evidence_ref");
    }
    const row = { ...cur, ...p, stage: b.to_stage, version: Number(cur.version) + 1 };
    sites.set(b.site_id, row);
    return HttpResponse.json(row);
  }),
  http.post(`${B}/dashboard/om-workspace/escalate`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { site_id: string; direction: string; committee_id?: string | null };
    return HttpResponse.json({
      event_id: "om-event-1", site_id: b.site_id, direction: b.direction,
      committee_id: b.committee_id ?? null,
    });
  }),
  http.post(`${B}/dashboard/om-workspace/checkin`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { site_id: string; qr_token_ref?: string | null; source?: string };
    if (!b.qr_token_ref || b.qr_token_ref.length < 8) {
      return problem(422, "validation_failed", "QR check-in required");
    }
    return HttpResponse.json({
      id: "om-checkin-1", site_id: b.site_id, source: b.source ?? "mobile",
      captured_at: new Date().toISOString(),
    });
  }),
];
