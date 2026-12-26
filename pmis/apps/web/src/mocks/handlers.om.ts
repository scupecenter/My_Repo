// MSW handlers for the O&M workspace (999749): switcher/role routing, the
// O&M dashboard counts, steering escalation and QR check-in. The one
// lifecycle door is mocked in handlers.dashboard. The mock enables
// om.workspace so the surfaces can be exercised; the database ships it OFF.
import { http, HttpResponse } from "msw";
import { API_BASE } from "@/api/client";
import { guard, problem } from "./handlers";

const B = API_BASE;

export const omHandlers = [
  // GET /dashboard/om-workspace is served by handlers.dashboard (union body).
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
