import { describe, expect, it } from "vitest";
import { createAdapters, registerAdaptersIntoCenter } from "../src/integrations/channels";
import { channelRegistry, classify, MockAdapter, recipientOk, renderMessage, type ChannelConfig, type FetchLike } from "../src/notifications/channel-registry";
import { buildCustomRequest, validateCustomChannel, type CustomChannelDefinition } from "../src/notifications/custom-channel";

/** N-063: the provider adapters against a stubbed fetch (request shape, answer mapping, no key in an error), the mock, and the message text. No network, no database. */
type Call = { url: string; init: Parameters<FetchLike>[1] };
function stub(status: number, body: unknown = {}, calls: Call[] = []): FetchLike {
  return (url, init) => {
    calls.push({ url, init });
    return Promise.resolve({ status, json: () => Promise.resolve(body) });
  };
}
const cfg = (sender = "", templates: Record<string, string> = {}): ChannelConfig => ({ provider: "default", sender, templates, max_attempts: 3, backoff_minutes: [1, 5, 30] });
const TG = "123456789:AAEhBP0av28TESTtokenTESTtokenTESTtoken0";

describe("answer mapping", () => {
  it("2xx is ok, 408 429 and 5xx are tried again, other answers are permanent", () => {
    expect(classify(200)).toEqual({ ok: true, retry: false });
    expect(classify(429)).toEqual({ ok: false, retry: true });
    expect(classify(503)).toEqual({ ok: false, retry: true });
    expect(classify(408)).toEqual({ ok: false, retry: true });
    expect(classify(400)).toEqual({ ok: false, retry: false });
    expect(classify(401)).toEqual({ ok: false, retry: false });
  });
});

describe("telegram", () => {
  it("posts sendMessage with the chat id and text, and returns the message id", async () => {
    const calls: Call[] = [];
    const a = createAdapters(stub(200, { ok: true, result: { message_id: 77 } }, calls)).telegram;
    expect(a.validateSecret(TG)).toBeNull();
    expect(a.validateSecret("nope")).not.toBeNull();
    const r = await a.send({ to: "@ops_group", text: "Hello", key: "k1" }, cfg(), TG);
    expect(r).toMatchObject({ ok: true, id: "77" });
    expect(calls[0]!.url).toBe(`https://api.telegram.org/bot${TG}/sendMessage`);
    expect(calls[0]!.init.redirect).toBe("manual");
    expect(JSON.parse(calls[0]!.init.body)).toEqual({ chat_id: "@ops_group", text: "Hello" });
  });
  it("a wrong key is permanent, a busy provider is tried again, and no error text holds the key", async () => {
    const dead = await createAdapters(stub(401)).telegram.send({ to: "12345", text: "x", key: "k" }, cfg(), TG);
    expect(dead).toMatchObject({ ok: false, retry: false, http: 401 });
    const busy = await createAdapters(stub(429)).telegram.send({ to: "12345", text: "x", key: "k" }, cfg(), TG);
    expect(busy).toMatchObject({ ok: false, retry: true });
    expect(JSON.stringify([dead, busy])).not.toContain(TG);
  });
});

describe("whatsapp", () => {
  it("posts a text message from the sender id with the bearer key and a number without the plus", async () => {
    const calls: Call[] = [];
    const a = createAdapters(stub(200, { messages: [{ id: "wamid.1" }] }, calls)).whatsapp;
    const r = await a.send({ to: "+218910000000", text: "Hi", key: "k" }, cfg("1234567890"), "T".repeat(30));
    expect(r).toMatchObject({ ok: true, id: "wamid.1" });
    expect(calls[0]!.url).toBe("https://graph.facebook.com/v20.0/1234567890/messages");
    expect(calls[0]!.init.headers.authorization).toBe(`Bearer ${"T".repeat(30)}`);
    expect(JSON.parse(calls[0]!.init.body)).toEqual({ messaging_product: "whatsapp", to: "218910000000", type: "text", text: { body: "Hi" } });
  });
  it("refuses to send without a sender and maps a server error to a retry", async () => {
    const a = createAdapters(stub(500)).whatsapp;
    expect(await a.send({ to: "+218910000000", text: "x", key: "k" }, cfg(), "T".repeat(30))).toMatchObject({ ok: false, retry: false });
    expect(await a.send({ to: "+218910000000", text: "x", key: "k" }, cfg("1234567890"), "T".repeat(30))).toMatchObject({ ok: false, retry: true });
  });
});

describe("whatsapp approved template (migration 9626)", () => {
  it("sends a template message with name, language and the text as first body parameter when configured", async () => {
    const calls: Call[] = [];
    const a = createAdapters(stub(200, { messages: [{ id: "wamid.2" }] }, calls)).whatsapp;
    const r = await a.send({ to: "+218910000000", text: "Task assigned\nhttps://example/tasks/1", key: "k" },
      cfg("1234567890", { approved_template_name: "task_notice", approved_template_language: "ar" }), "T".repeat(30));
    expect(r).toMatchObject({ ok: true, id: "wamid.2" });
    expect(JSON.parse(calls[0]!.init.body)).toEqual({
      messaging_product: "whatsapp", to: "218910000000", type: "template",
      template: { name: "task_notice", language: { code: "ar" },
        components: [{ type: "body", parameters: [{ type: "text", text: "Task assigned https://example/tasks/1" }] }] },
    });
  });
});

describe("sms", () => {
  it("posts a form with basic authentication from ACCOUNT:TOKEN", async () => {
    const calls: Call[] = [];
    const a = createAdapters(stub(201, { sid: "SM1" }, calls)).sms;
    expect(a.validateSecret("ACabcdef12345678:token1234567890")).toBeNull();
    expect(a.validateSecret("no-colon")).not.toBeNull();
    const r = await a.send({ to: "+218910000000", text: "Hi there", key: "k" }, cfg("+15005550006"), "ACabcdef12345678:token1234567890");
    expect(r).toMatchObject({ ok: true, id: "SM1" });
    expect(calls[0]!.url).toBe("https://api.twilio.com/2010-04-01/Accounts/ACabcdef12345678/Messages.json");
    expect(calls[0]!.init.headers.authorization).toBe(`Basic ${Buffer.from("ACabcdef12345678:token1234567890").toString("base64")}`);
    const form = new URLSearchParams(calls[0]!.init.body);
    expect([form.get("To"), form.get("From"), form.get("Body")]).toEqual(["+218910000000", "+15005550006", "Hi there"]);
  });
});

describe("a network failure", () => {
  it("is tried again and says only that the request failed", async () => {
    const boom: FetchLike = () => Promise.reject(new Error(`connect failed for ${TG}`));
    const r = await createAdapters(boom).telegram.send({ to: "12345", text: "x", key: "k" }, cfg(), TG);
    expect(r).toEqual({ ok: false, retry: true, error: "request failed" });
  });
});

describe("mock", () => {
  it("records a message and answers by the target", async () => {
    const m = new MockAdapter();
    expect(await m.send({ to: "mock-1", text: "a", key: "k" })).toMatchObject({ ok: true, id: "mock-1" });
    expect(await m.send({ to: "fail-retry-1", text: "a", key: "k" })).toMatchObject({ ok: false, retry: true });
    expect(await m.send({ to: "fail-dead-1", text: "a", key: "k" })).toMatchObject({ ok: false, retry: false });
    expect(m.sent).toHaveLength(1);
  });
});

describe("the message text", () => {
  const payload = { event: "task_assigned", title: "Task assigned", link: "/tasks/1", at: "2026-12-01T09:00:00Z" };
  it("uses the template of the event, then the default, then the built-in text; a relative link gets the base address", () => {
    expect(renderMessage({}, payload, "https://pmis.test", 1000)).toBe("Task assigned\nhttps://pmis.test/tasks/1");
    expect(renderMessage({ default: "{title} ({event})" }, payload, undefined, 1000)).toBe("Task assigned (task_assigned)");
    expect(renderMessage({ default: "D", task_assigned: "{title} at {at}" }, payload, undefined, 1000)).toBe("Task assigned at 2026-12-01T09:00:00Z");
  });
  it("names a record event from its register and cuts the text to the channel limit", () => {
    expect(renderMessage({}, { event: "record_created", register_key: "issues" }, undefined, 1000)).toBe("issues: record_created");
    expect(renderMessage({ default: "x".repeat(50) }, payload, undefined, 10)).toHaveLength(10);
  });
  it("checks the shape of a recipient", () => {
    expect(recipientOk("sms", "+218910000000")).toBe(true);
    expect(recipientOk("sms", "0910000000")).toBe(false);
    expect(recipientOk("telegram", "-1001234567890")).toBe(true);
    expect(recipientOk("telegram", "@ops_group")).toBe(true);
    expect(recipientOk("telegram", "x")).toBe(false);
  });
});

describe("admin-defined channel (9627)", () => {
  const def: CustomChannelDefinition = {
    key: "custom_ops_chat", label_en: "Ops chat", label_ar: "محادثة العمليات", enabled: false,
    endpoint: "https://hooks.example.test/send", method: "POST", auth: "hmac_sha256",
    sender: "pmis", payload_template: '{"to":"{to}","text":"{text}"}', templates: {},
    events: ["task_assigned"], max_text: 1000, max_attempts: 3, backoff_minutes: [1, 5, 30],
  };
  it("validates the definition and refuses a bad endpoint or payload", () => {
    expect(validateCustomChannel(def)).toEqual([]);
    expect(validateCustomChannel({ ...def, endpoint: "http://x.test" }).join(" ")).toContain("/endpoint");
    expect(validateCustomChannel({ ...def, payload_template: '{"a":1}' }).join(" ")).toContain("/payload_template");
    expect(validateCustomChannel({ ...def, key: "whatsapp" }).join(" ")).toContain("/key");
  });
  it("builds a signed request with JSON-escaped text and no secret in the body", () => {
    const r = buildCustomRequest(def, { to: "room-1", text: 'Hi "ops"\nline', key: "d1" }, "fake-secret", 1700000000);
    expect(JSON.parse(r.body)).toEqual({ to: "room-1", text: 'Hi "ops"\nline' });
    expect(r.body).not.toContain("fake-secret");
    expect(r.headers["x-timestamp"]).toBe("1700000000");
    expect(r.headers["x-signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);
  });
});

describe("central registry wiring", () => {
  it("the one adapter set plugs into the central notification registry (no second unit)", async () => {
    registerAdaptersIntoCenter(createAdapters(stub(200, { ok: true, result: { message_id: 9 } })));
    expect(channelRegistry.keys()).toEqual(expect.arrayContaining(["whatsapp", "sms", "telegram", "mock"]));
    const r = await channelRegistry.send("telegram", { to: "@ops_group", text: "Hello", key: "k1" },
      { provider: "default", sender: "", templates: {}, max_attempts: 3, backoff_minutes: [1, 5, 30] }, TG);
    expect(r).toMatchObject({ ok: true, id: "9" });
  });
});
