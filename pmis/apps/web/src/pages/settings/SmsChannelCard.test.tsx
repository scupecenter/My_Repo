import { http, HttpResponse } from "msw";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { API_BASE } from "@/api/client";
import { server } from "@/mocks/server";
import { renderApp, signIn, pickSelect } from "@/test/utils";
import { SmsChannelCard, previewSmsTemplate, SMS_LIMIT } from "./SmsChannelCard";

/** SMS channel card: dormant without the channels doors, complete settings once they exist. The channels doors land with #2819; these handlers stand in for them. */
const smsRow = (over: Record<string, unknown> = {}) => ({
  channel: "sms",
  enabled: false,
  provider: "default",
  sender: "",
  has_key: false,
  templates: {},
  max_attempts: 3,
  backoff_minutes: [1, 5, 30],
  version: 1,
  updated_at: null,
  queued: 0,
  held: 0,
  sent_24h: 0,
  dead_24h: 0,
  last_error: null,
  ...over,
});
const overview = (row: Record<string, unknown>) => ({ master_enabled: true, locked: false, channels: [row] });

describe("SMS channel card", () => {
  it("cuts the template preview to the SMS limit of 480 characters", () => {
    expect(previewSmsTemplate("x".repeat(600))).toHaveLength(SMS_LIMIT);
    expect(previewSmsTemplate("{title} ({event})")).toBe("Task T-102 assigned (task_assigned)");
  });

  it("stays dormant when the channels doors are not installed", async () => {
    await signIn("pm");
    server.use(http.get(`${API_BASE}/settings/integrations/outbound/channels`, () => HttpResponse.json({ code: "not_found" }, { status: 404 })));
    renderApp(<SmsChannelCard />);
    expect(await screen.findByTestId("sms-dormant")).toHaveTextContent(/channels foundation/i);
    expect(screen.queryByTestId("sms-edit")).toBeNull();
  });

  it("saves provider, sender, key, templates and retry with a reason, and turns on", async () => {
    await signIn("pm");
    const u = userEvent.setup();
    let row = smsRow();
    let putBody: Record<string, unknown> | null = null;
    server.use(
      http.get(`${API_BASE}/settings/integrations/outbound/channels`, () => HttpResponse.json(overview(row))),
      http.put(`${API_BASE}/settings/integrations/outbound/channels/sms`, async ({ request }) => {
        putBody = (await request.json()) as Record<string, unknown>;
        row = smsRow({ enabled: true, provider: "twilio", sender: "+15005550006", has_key: true, version: 2 });
        return HttpResponse.json(overview(row));
      }),
    );
    renderApp(<SmsChannelCard />);
    expect(await screen.findByTestId("sms-state")).toHaveTextContent(/OFF/i);
    await u.click(screen.getByTestId("sms-edit"));
    await u.click(await screen.findByTestId("sms-enabled"));
    await pickSelect(u, screen.getByTestId("sms-provider"), "twilio");
    await u.type(screen.getByTestId("sms-sender"), "+15005550006");
    await u.type(screen.getByTestId("sms-secret"), "ACabcdef12345678:token1234567890");
    await u.type(screen.getByTestId("sms-template-default"), "Hello {{title}}");
    expect(screen.getByTestId("sms-preview")).toHaveTextContent("Hello Task T-102 assigned");
    await u.type(await screen.findByTestId("sms-dialog-reason"), "Owner approved SMS alerts");
    await u.click(screen.getByTestId("sms-dialog-submit"));
    await waitFor(() => expect(screen.getByTestId("sms-state")).toHaveTextContent(/ON/i));
    expect(putBody).toMatchObject({ provider: "twilio", sender: "+15005550006", secret: "ACabcdef12345678:token1234567890", max_attempts: 3, backoff_minutes: [1, 5, 30] });
  });

  it("refuses a test while off and requeues a failed delivery with a reason", async () => {
    await signIn("pm");
    const u = userEvent.setup();
    let requeued: Record<string, unknown> | null = null;
    server.use(
      http.get(`${API_BASE}/settings/integrations/outbound/channels`, () => HttpResponse.json(overview(smsRow()))),
      http.get(`${API_BASE}/settings/integrations/outbound`, () =>
        HttpResponse.json({
          enabled: true,
          locked: false,
          version: 1,
          event_kinds: ["task_assigned"],
          register_keys: [],
          destinations: [
            { id: "d0000000-0000-4000-8000-000000000001", kind: "sms", label: "Ops SMS", target: "+218910000000", has_secret: false, events: ["task_assigned"], registers: [], active: true, archived_at: null, updated_at: "", queued: 0, dead: 0 },
          ],
        }),
      ),
      http.get(`${API_BASE}/settings/integrations/outbound/deliveries`, () =>
        HttpResponse.json({
          items: [
            { id: "e0000000-0000-4000-8000-000000000001", destination: "Ops SMS", kind: "sms", event: "task_assigned", status: "dead", attempts: 3, last_status: 400, last_error: "HTTP 400", created_at: "2026-12-11T10:00:00Z", sent_at: null },
          ],
        }),
      ),
      http.post(`${API_BASE}/settings/integrations/outbound/deliveries/:id/requeue`, async ({ request }) => {
        requeued = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "e0000000-0000-4000-8000-000000000001", status: "queued" });
      }),
    );
    renderApp(<SmsChannelCard />);
    expect(await screen.findByTestId("sms-test-disabled")).toBeInTheDocument();
    expect(screen.getByTestId("sms-test-d0000000-0000-4000-8000-000000000001")).toBeDisabled();
    await u.click(screen.getByTestId("sms-requeue-e0000000-0000-4000-8000-000000000001"));
    await u.type(await screen.findByTestId("sms-requeue-dialog-reason"), "Provider key fixed, try again");
    await u.click(screen.getByTestId("sms-requeue-dialog-submit"));
    await waitFor(() => expect(requeued).toMatchObject({ reason: "Provider key fixed, try again" }));
  });
});
