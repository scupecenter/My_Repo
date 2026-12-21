import { describe, expect, it, vi } from "vitest";
import {
  CustomChannelAdapter,
  buildCustomRequest,
  customChannelDescriptor,
  customChannelReady,
  validateCustomChannel,
  type CustomChannelDefinition,
} from "../src/notifications/custom-channel";

/**
 * Admin-defined channels (add-ability): a new internet program or provider is added from settings only —
 * catalogue entry, endpoint, auth, sender, payload template, events, attempts/backoff, a sealed key and a
 * test send. Unit tests only (no database, no network); every secret here is a fake placeholder.
 */
const discordLike: CustomChannelDefinition = {
  key: "custom_team_chat",
  label_en: "Team chat",
  label_ar: "محادثة الفريق",
  enabled: false,
  endpoint: "https://chat.example.invalid/api/webhooks/123/fake-placeholder",
  method: "POST",
  auth: "none",
  sender: "",
  payload_template: '{"content":"{text}"}',
  templates: { default: "{title}\n{link}" },
  events: ["approval_due", "sla_escalation"],
  max_text: 1000,
  max_attempts: 3,
  backoff_minutes: [1, 5, 30],
};
const smsGateway: CustomChannelDefinition = {
  ...discordLike,
  key: "custom_sms_gateway",
  label_en: "Local SMS gateway",
  endpoint: "https://sms.example.invalid/v1/send",
  auth: "bearer",
  sender: "SHAM",
  payload_template: '{"to":"{to}","from":"{sender}","text":"{text}","ref":"{key}"}',
  events: ["approval_due"],
  max_text: 480,
};

describe("admin-defined notification channels", () => {
  it("accepts a chat-webhook program and an SMS gateway defined entirely in settings", () => {
    expect(validateCustomChannel(discordLike)).toEqual([]);
    expect(validateCustomChannel(smsGateway)).toEqual([]);
    expect(customChannelDescriptor(discordLike)).toMatchObject({ key: "custom_team_chat", defaultOn: false, needsKey: false });
    expect(customChannelDescriptor(smsGateway).needsKey).toBe(true);
  });

  it("refuses a built-in key, an http endpoint, credentials in the URL and an unknown placeholder", () => {
    expect(validateCustomChannel({ ...discordLike, key: "sms" })[0]).toContain("/key");
    expect(validateCustomChannel({ ...discordLike, endpoint: "http://chat.example.invalid/x" })[0]).toContain("/endpoint");
    expect(validateCustomChannel({ ...discordLike, endpoint: "https://user:fake@chat.example.invalid/x" })[0]).toContain("/endpoint");
    expect(validateCustomChannel({ ...discordLike, payload_template: '{"content":"{body}"}' })[0]).toContain("unknown placeholder");
    expect(validateCustomChannel({ ...discordLike, payload_template: "not json {text}" })[0]).toContain("/payload_template");
    expect(validateCustomChannel({ ...discordLike, headers: { cookie: "x" } })[0]).toContain("/headers/cookie");
  });

  it("cannot be turned on without its sealed key, unless auth is none", () => {
    expect(customChannelReady(smsGateway, false)).toContain("/secret");
    expect(customChannelReady(smsGateway, true)).toBeNull();
    expect(customChannelReady(discordLike, false)).toBeNull();
  });

  it("renders the payload with JSON escaping and puts the secret only in its auth header", () => {
    const req = buildCustomRequest(smsGateway, { to: "+218900000000", text: 'a "quoted"\nline', key: "d1" }, "fake-placeholder-key");
    expect(JSON.parse(req.body)).toEqual({ to: "+218900000000", from: "SHAM", text: 'a "quoted"\nline', ref: "d1" });
    expect(req.headers.authorization).toBe("Bearer fake-placeholder-key");
    expect(req.body).not.toContain("fake-placeholder-key");
  });

  it("signs an HMAC channel and never leaks the secret into an error", async () => {
    const def = { ...smsGateway, auth: "hmac_sha256" as const };
    const req = buildCustomRequest(def, { to: "x", text: "hi", key: "d2" }, "fake-placeholder-key", 1700000000, "nonce-0123456789abcdef");
    expect(req.headers["x-timestamp"]).toBe("1700000000");
    // ARCH46-27: fresh nonce + stable delivery key, both inside the signature
    expect(req.headers["x-nonce"]).toBe("nonce-0123456789abcdef");
    expect(req.headers["x-delivery"]).toBe("d2");
    expect(req.headers["x-signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);
    const fetchFn = vi.fn(async () => ({ status: 401, json: async () => ({}) }));
    const r = await new CustomChannelAdapter(def, fetchFn).send({ to: "x", text: "hi", key: "d2" }, "fake-placeholder-key");
    expect(r).toEqual({ ok: false, retry: false, http: 401, error: "HTTP 401" });
  });

  it("test-sends through the real definition and maps retry answers like the built-in channels", async () => {
    const seen: { url: string; body: string }[] = [];
    const fetchFn = vi.fn(async (url: string, init: { body: string }) => {
      seen.push({ url, body: init.body });
      return { status: 503, json: async () => ({}) };
    });
    const r = await new CustomChannelAdapter(discordLike, fetchFn as never).testSend("");
    expect(r).toMatchObject({ ok: false, retry: true, http: 503 });
    expect(JSON.parse(seen[0]?.body ?? "{}")).toEqual({ content: "Test notification" });
    const okFetch = vi.fn(async () => ({ status: 200, json: async () => ({ id: "m-1" }) }));
    await expect(new CustomChannelAdapter(discordLike, okFetch as never).testSend("")).resolves.toMatchObject({ ok: true, id: "m-1" });
  });
});
