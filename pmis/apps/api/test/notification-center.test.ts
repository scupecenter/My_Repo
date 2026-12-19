import { describe, expect, it, vi } from "vitest";
import {
  CHANNEL_DESCRIPTORS,
  CHANNEL_KEYS,
  ChannelRegistry,
  MockAdapter,
  classify,
  postJson,
  recipientOk,
  renderMessage,
} from "../src/notifications/channel-registry";
import { NotificationCenterService } from "../src/notifications/notification-center.service";
import { escalationPlan, escalationStepDefaults } from "../src/notifications/escalation";

/**
 * The centralized notification module: the central channel registry. Unit tests only (no database): the registry, the mock
 * adapter, the answer mapping, the message text and the routing decision with stubbed collaborators.
 */
function stubFetch(status: number, json: unknown) {
  return vi.fn(async () => ({ status, json: async () => json }));
}

describe("the channel registry", () => {
  it("holds the eight channels, all off by default, each with its settings route", () => {
    expect(CHANNEL_KEYS).toEqual(["in_app", "email", "sms", "whatsapp", "telegram", "web_push", "webhook", "chat"]);
    expect(CHANNEL_DESCRIPTORS.every((d) => d.settingsRoute.startsWith("/admin/settings/"))).toBe(true);
    expect(CHANNEL_DESCRIPTORS.filter((d) => d.needsKey).map((d) => d.key)).toEqual(["sms", "whatsapp", "telegram"]);
  });

  it("starts with the mock adapter only; an adapter plugs in by its channel key", () => {
    const registry = new ChannelRegistry();
    expect(registry.keys()).toEqual(["mock"]);
    const mock = registry.get("mock") as MockAdapter;
    expect(mock.channel).toBe("mock");
    const replacement = new MockAdapter();
    registry.register(replacement);
    expect(registry.get("mock")).toBe(replacement);
    expect(registry.has("sms")).toBe(false);
  });

  it("the worker never names a channel: it sends through the registry and gets the adapter answer", async () => {
    const registry = new ChannelRegistry();
    const cfg = { provider: "default", sender: "", templates: {}, max_attempts: 3, backoff_minutes: [1, 5, 30] };
    const ok = await registry.send("mock", { to: "test-target", text: "hello", key: "d1" }, cfg, "");
    expect(ok).toEqual({ ok: true, retry: false, id: "mock-1" });
    expect((registry.get("mock") as MockAdapter).sent).toEqual([{ to: "test-target", text: "hello", key: "d1" }]);
    const retry = await registry.send("mock", { to: "fail-retry-x", text: "hello", key: "d2" }, cfg, "");
    expect(retry).toEqual({ ok: false, retry: true, http: 503, error: "HTTP 503" });
    const dead = await registry.send("mock", { to: "fail-dead-x", text: "hello", key: "d3" }, cfg, "");
    expect(dead).toEqual({ ok: false, retry: false, http: 400, error: "HTTP 400" });
    const missing = await registry.send("sms", { to: "+218910000000", text: "hello", key: "d4" }, cfg, "");
    expect(missing).toEqual({ ok: false, retry: false, error: "no adapter for sms" });
  });
});

describe("the answer mapping", () => {
  it("2xx is ok; 408, 429 and 5xx are tried again; other answers are permanent", () => {
    expect(classify(200)).toEqual({ ok: true, retry: false });
    expect(classify(201)).toEqual({ ok: true, retry: false });
    expect(classify(408)).toEqual({ ok: false, retry: true });
    expect(classify(429)).toEqual({ ok: false, retry: true });
    expect(classify(503)).toEqual({ ok: false, retry: true });
    expect(classify(400)).toEqual({ ok: false, retry: false });
    expect(classify(401)).toEqual({ ok: false, retry: false });
    expect(classify(404)).toEqual({ ok: false, retry: false });
  });

  it("posts over a stubbed fetch with the request shape, and refuses a non-https URL without a network", async () => {
    const fetchFn = stubFetch(200, { ok: true });
    const res = await postJson(fetchFn, "https://example.test/hook", { "content-type": "application/json" }, "{}");
    expect(res).toEqual({ http: 200, json: { ok: true } });
    expect(fetchFn).toHaveBeenCalledOnce();
    const [[url, init]] = fetchFn.mock.calls as unknown as [[string, { method: string; redirect: string }]];
    expect(url).toBe("https://example.test/hook");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    expect(await postJson(fetchFn, "http://example.test/hook", {}, "{}")).toEqual({ error: "https only" });
    expect(fetchFn).toHaveBeenCalledOnce();
  });
});

describe("the message text", () => {
  const payload = { event: "approval_due", title: "Approval waiting", link: "/tasks/1", at: "2026-12-11 09:30" };
  it("uses the template of the event, then the default, then the built-in text; a relative link gets the base address", () => {
    expect(renderMessage({ approval_due: "{title} ({event}) {link} at {at}" }, payload, "https://pmis.example/", 1000)).toBe(
      "Approval waiting (approval_due) https://pmis.example/tasks/1 at 2026-12-11 09:30",
    );
    expect(renderMessage({ default: "{title}" }, payload, undefined, 1000)).toBe("Approval waiting");
    expect(renderMessage({}, payload, undefined, 1000)).toBe("Approval waiting\n/tasks/1");
    expect(renderMessage(null, payload, undefined, 1000)).toBe("Approval waiting\n/tasks/1");
  });

  it("cuts the text to the channel limit (SMS 480, the others 1000)", () => {
    const long = renderMessage({ default: "{title}" }, { ...payload, title: "x".repeat(600) }, undefined, 480);
    expect(long.length).toBe(480);
    expect(long.endsWith("…")).toBe(true);
    expect(renderMessage({ default: "{title}" }, { ...payload, title: "x".repeat(600) }, undefined, 1000).length).toBe(600);
  });

  it("checks the shape of a recipient", () => {
    expect(recipientOk("sms", "+218910000000")).toBe(true);
    expect(recipientOk("sms", "0910000000")).toBe(false);
    expect(recipientOk("whatsapp", "+218910000000")).toBe(true);
    expect(recipientOk("telegram", "@ops_group")).toBe(true);
    expect(recipientOk("telegram", "123456")).toBe(true);
    expect(recipientOk("telegram", "ab")).toBe(false);
    expect(recipientOk("mock", "test")).toBe(false);
    expect(recipientOk("mock", "test-target")).toBe(true);
  });
});

describe("the notification center", () => {
  function center(overrides: { policy?: unknown; catalogue?: unknown; channelsTable?: string | null; channelRows?: unknown[]; masterOn?: boolean; dests?: unknown[]; mailOn?: boolean; pushOn?: boolean } = {}) {
    const queryRaw = vi.fn(async (sql: unknown) => {
      const text = JSON.stringify(sql);
      if (text.includes("notif_catalogue")) {
        return [{ policy: overrides.policy ?? {}, catalogue: overrides.catalogue ?? [] }];
      }
      if (text.includes("notifications.policy")) return [{ policy: overrides.policy ?? {} }];
      if (text.includes("to_regprocedure")) return [{ t: overrides.channelsTable ? "outbound_channels_json()" : null }];
      if (text.includes("outbound_channels_json() AS j")) return [{ j: { channels: overrides.channelRows ?? [] } }];
      if (text.includes("integrations.outbound_enabled")) return [{ on: overrides.masterOn ?? false }];
      if (text.includes("FROM outbound_destinations")) return overrides.dests ?? [];
      return [];
    });
    const db = { tx: { $queryRaw: queryRaw } };
    const mail = { enabled: false, effectiveCfg: async () => ({ enabled: overrides.mailOn ?? false }) };
    const push = { enabled: false, effectiveVapid: async () => ({ enabled: overrides.pushOn ?? false }) };
    const svc = new NotificationCenterService(db as never, mail as never, push as never);
    return { svc, queryRaw };
  }

  it("reads the channels of a type from the stored matrix, else the catalogue defaults; new channels default off", async () => {
    const { svc } = center({
      policy: { matrix: [{ type_code: "approval_due", channels: { in_app: true, email: true, sms: true }, cells: [] }] },
      catalogue: [{ code: "approval_due", default_channels: { in_app: true, email: true } }],
    });
    expect(await svc.channelsFor("approval_due")).toEqual({
      in_app: true,
      email: true,
      sms: true,
      whatsapp: false,
      telegram: false,
      web_push: false,
      webhook: false,
      chat: false,
    });
    const { svc: svc2 } = center({ catalogue: [{ code: "task_rejected", default_channels: { in_app: true, email: false } }] });
    expect(await svc2.channelsFor("task_rejected")).toEqual({
      in_app: true,
      email: false,
      sms: false,
      whatsapp: false,
      telegram: false,
      web_push: false,
      webhook: false,
      chat: false,
    });
    const { svc: svc3 } = center();
    expect(await svc3.channelsFor("mention")).toEqual({
      in_app: true,
      email: false,
      sms: false,
      whatsapp: false,
      telegram: false,
      web_push: false,
      webhook: false,
      chat: false,
    });
  });

  it("reports readiness per channel: email and web push off without their Settings switch, messenger channels not installed yet", async () => {
    const { svc } = center();
    const r = await svc.readiness();
    expect(r.in_app).toEqual({ on: true, reason: "In-app notices are always written." });
    expect(r.email.on).toBe(false);
    expect(r.email.reason).toMatch(/SMTP is not switched on in Settings/);
    expect(r.web_push.on).toBe(false);
    expect(r.web_push.reason).toMatch(/VAPID is not switched on in Settings/);
    expect(r.sms).toEqual({ on: false, reason: "The channels table is not installed yet." });
    expect(r.webhook).toEqual({ on: false, reason: "The outbound master switch is off." });
  });

  it("reports email and web push on from the live sealed Settings, even when the sync snapshots still say off (12412)", async () => {
    const { svc } = center({
      mailOn: true, pushOn: true,
      policy: { matrix: [{ type_code: "approval_due", channels: { in_app: true, email: true, web_push: true }, cells: [] }] },
      catalogue: [{ code: "approval_due", default_channels: { in_app: true, email: true } }],
    });
    const r = await svc.readiness();
    expect(r.email).toEqual({ on: true, reason: "SMTP is switched on in Settings." });
    expect(r.web_push).toEqual({ on: true, reason: "VAPID is switched on in Settings." });
    const plan = await svc.route("approval_due");
    expect(plan.channels).toEqual(["in_app", "email", "web_push"]);
    expect(plan.blocked).toEqual([]);
  });

  it("reports a messenger channel on only when its row is enabled and has a key", async () => {
    const { svc } = center({
      channelsTable: "outbound_channels",
      channelRows: [
        { channel: "sms", enabled: true, has_key: true },
        { channel: "whatsapp", enabled: true, has_key: false },
        { channel: "telegram", enabled: false, has_key: true },
      ],
      masterOn: true,
      dests: [{ kind: "webhook", n: 2 }],
    });
    const r = await svc.readiness();
    expect(r.sms.on).toBe(true);
    expect(r.whatsapp).toEqual({ on: false, reason: "The channel is on but has no key." });
    expect(r.telegram).toEqual({ on: false, reason: "The channel is off." });
    expect(r.webhook).toEqual({ on: true, reason: "2 active destination(s)." });
    expect(r.chat).toEqual({ on: false, reason: "No active chat destination." });
  });

  it("routes a notice only to the channels the policy chooses and that can send; the rest are blocked with a reason", async () => {
    const { svc } = center({
      policy: { matrix: [{ type_code: "approval_due", channels: { in_app: true, email: true, sms: true, web_push: true }, cells: [] }] },
      catalogue: [{ code: "approval_due", default_channels: { in_app: true, email: true } }],
    });
    const plan = await svc.route("approval_due");
    expect(plan.channels).toEqual(["in_app"]);
    expect(plan.blocked.map((b) => b.channel)).toEqual(["email", "sms", "web_push"]);
    expect(plan.blocked.find((b) => b.channel === "email")?.reason).toMatch(/SMTP/);
  });

  it("sends through the registry and renders the text to the channel limit", async () => {
    const { svc } = center();
    const text = svc.renderFor("sms", { default: "{title} {link}" }, { title: "Hi", link: "/tasks/1" }, "https://pmis.example");
    expect(text).toBe("Hi https://pmis.example/tasks/1");
    const res = await svc.sendThroughAdapter("mock", { to: "test", text, key: "k1" }, { provider: "default", sender: "", templates: {}, max_attempts: 3, backoff_minutes: [1, 5, 30] }, "");
    expect(res.ok).toBe(true);
    expect(svc.messengerChannels()).toEqual(["mock"]);
    expect(svc.extraChannels()).toEqual(["sms", "whatsapp", "telegram", "web_push", "webhook", "chat"]);
  });

  it("admin-defined channels join the center from settings: off by default, matrix column, routed only when on and ready", async () => {
    const { svc } = center({
      policy: { matrix: [{ type_code: "approval_due", channels: { custom_ops: true, custom_chat: true } }] },
    });
    const base = {
      label_en: "Ops", label_ar: "العمليات", endpoint: "https://example.test/hook", method: "POST" as const,
      auth: "bearer" as const, sender: "ops", payload_template: '{"text":"{text}"}', templates: { default: "{title}" },
      events: ["approval_due"], max_text: 1000, max_attempts: 3, backoff_minutes: [1, 5, 30],
    };
    const fetchFn = stubFetch(200, { id: "m1" });
    svc.registerCustomChannels(
      [
        { ...base, key: "custom_ops", enabled: true },
        { ...base, key: "custom_chat", enabled: false },
      ],
      fetchFn as never,
      { custom_ops: true },
    );
    expect(svc.customDescriptors().map((d) => [d.key, d.defaultOn])).toEqual([["custom_ops", false], ["custom_chat", false]]);
    expect(await svc.customChannelsFor("approval_due")).toEqual({ custom_ops: true, custom_chat: true });
    expect(await svc.customChannelsFor("other_type")).toEqual({ custom_ops: false, custom_chat: false });
    const plan = await svc.routeCustom("approval_due");
    expect(plan.channels).toEqual(["custom_ops"]);
    expect(plan.blocked).toEqual([{ channel: "custom_chat", reason: "The channel is off." }]);
    const sent = await svc.sendCustom("custom_ops", { to: "ops", text: "hi", key: "k1" }, "placeholder");
    expect(sent.ok).toBe(true);
    const off = await svc.sendCustom("custom_chat", { to: "ops", text: "hi", key: "k2" }, "placeholder");
    expect(off).toEqual({ ok: false, retry: false, error: "The channel is off." });
  });
});

describe("escalation per-step channel/method and quiet-hours respect (9647)", () => {
  it("defaults are off: a stored 1008 step plans in-app only and does not wait for quiet hours", () => {
    const step = { kind: "task_assigned", after_hours: 24, to_manager: true, max_steps: 2 };
    expect(escalationStepDefaults(step)).toEqual({
      channels: ["in_app"], method: "in_app_only", respect_quiet_hours: false, quiet_hours_action: "defer",
    });
    expect(escalationPlan(step, { quietNow: true })).toEqual({
      writeNotice: true, channels: ["in_app"], blocked: [], deferred: false,
    });
  });

  it("in_app_and_channels copies to the recipient's own sms/whatsapp; other channels stay under the admin matrix", () => {
    const step = {
      kind: "task_assigned", after_hours: 24,
      channels: ["in_app", "whatsapp", "sms", "telegram", "web_push"],
      method: "in_app_and_channels" as const, respect_quiet_hours: true, quiet_hours_action: "defer" as const,
    };
    const plan = escalationPlan(step, { quietNow: false });
    expect(plan.channels).toEqual(["in_app", "whatsapp", "sms"]);
    expect(plan.blocked.map((b) => b.channel)).toEqual(["telegram", "web_push"]);
  });

  it("respecting quiet hours defers, or writes in-app only; a mandatory kind never waits", () => {
    const base = {
      kind: "task_assigned", after_hours: 24, channels: ["in_app", "whatsapp"],
      method: "in_app_and_channels" as const, respect_quiet_hours: true,
    };
    expect(escalationPlan({ ...base, quiet_hours_action: "defer" }, { quietNow: true })).toMatchObject({
      writeNotice: false, channels: [], deferred: true,
    });
    expect(escalationPlan({ ...base, quiet_hours_action: "in_app_only" }, { quietNow: true })).toMatchObject({
      writeNotice: true, channels: ["in_app"], deferred: false,
    });
    expect(escalationPlan({ ...base, quiet_hours_action: "defer" }, { quietNow: true, mandatory: true }).channels)
      .toEqual(["in_app", "whatsapp"]);
    // method off: chosen channels are blocked with the reason, never sent
    expect(escalationPlan({ ...base, method: "in_app_only", respect_quiet_hours: false }, { quietNow: false }).blocked)
      .toEqual([{ channel: "whatsapp", reason: "The step method is in-app only." }]);
  });
});
