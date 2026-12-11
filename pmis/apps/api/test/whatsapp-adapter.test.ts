import { describe, expect, it } from "vitest";
import {
  WhatsappAdapter,
  classify,
  postJson,
  recipientOkWhatsapp,
  registerWhatsappAdapter,
  renderWhatsappMessage,
  shouldSendWhatsapp,
  whatsappAdapter,
  type ChannelConfig,
  type FetchLike,
  type ProviderAdapter,
} from "../src/notifications/whatsapp.adapter";
import {
  WHATSAPP_BUILTIN_TEMPLATES,
  validateWhatsappChannelSettings,
  whatsappChannelDefaults,
  whatsappTemplatePreview,
} from "../src/notifications/whatsapp-channel";

/**
 * WhatsApp adapter (N-063): the provider call against a stubbed fetch (request shape,
 * answer mapping, retry or dead, no key in an error), the settings validation, the
 * message text and the inert gate. No network, no database. The quiet hold itself lives
 * in the outbound worker of #2819 and is covered by its `notification-channels.test.ts`;
 * here the gate proves the adapter is never reached while the channel is off or has no
 * key.
 */
type Call = { url: string; init: Parameters<FetchLike>[1] };
function stub(status: number, body: unknown = {}, calls: Call[] = []): FetchLike {
  return (url, init) => {
    calls.push({ url, init });
    return Promise.resolve({ status, json: () => Promise.resolve(body) });
  };
}
const KEY = "T".repeat(30);
const CFG: ChannelConfig = { provider: "whatsapp-business-cloud", sender: "1234567890", templates: {}, max_attempts: 3, backoff_minutes: [1, 5, 30] };
const MSG = { to: "+218910000000", text: "Hi", key: "k1" };

describe("answer mapping (N-063)", () => {
  it("2xx is ok, 429 and 5xx are tried again, other 4xx are dead at once", () => {
    expect(classify(200)).toEqual({ ok: true, retry: false });
    expect(classify(201)).toEqual({ ok: true, retry: false });
    expect(classify(429)).toEqual({ ok: false, retry: true });
    expect(classify(500)).toEqual({ ok: false, retry: true });
    expect(classify(503)).toEqual({ ok: false, retry: true });
    expect(classify(400)).toEqual({ ok: false, retry: false });
    expect(classify(401)).toEqual({ ok: false, retry: false });
    expect(classify(403)).toEqual({ ok: false, retry: false });
    expect(classify(404)).toEqual({ ok: false, retry: false });
    // N-063 verbatim: 408 is a 4xx, so it is dead here. The registry of #3881 and the
    // engine of #2819 map it retry; the merge must pick one mapping (see the spec).
    expect(classify(408)).toEqual({ ok: false, retry: false });
  });
});

describe("the request", () => {
  it("posts a text message from the sender id with the bearer key and a number without the plus", async () => {
    const calls: Call[] = [];
    const a = new WhatsappAdapter(stub(200, { messages: [{ id: "wamid.1" }] }, calls));
    const r = await a.send(MSG, CFG, KEY);
    expect(r).toMatchObject({ ok: true, id: "wamid.1" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://graph.facebook.com/v20.0/1234567890/messages");
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.redirect).toBe("manual");
    expect(calls[0]!.init.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0]!.init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(calls[0]!.init.body)).toEqual({ messaging_product: "whatsapp", to: "218910000000", type: "text", text: { body: "Hi" } });
  });

  it("refuses to send without a sender and never retries a wrong key or number", async () => {
    const a = new WhatsappAdapter(stub(500));
    expect(await a.send(MSG, { ...CFG, sender: "" }, KEY)).toMatchObject({ ok: false, retry: false, error: "sender not set" });
    expect(await a.send(MSG, CFG, KEY)).toMatchObject({ ok: false, retry: true });
    const dead = new WhatsappAdapter(stub(401));
    expect(await dead.send(MSG, CFG, KEY)).toMatchObject({ ok: false, retry: false, http: 401 });
    const gone = new WhatsappAdapter(stub(404));
    expect(await gone.send(MSG, CFG, KEY)).toMatchObject({ ok: false, retry: false, http: 404 });
    const busy = new WhatsappAdapter(stub(429));
    expect(await busy.send(MSG, CFG, KEY)).toMatchObject({ ok: false, retry: true, http: 429 });
  });

  it("a timeout or a network failure is tried again and says only that, never the key", async () => {
    const timeout: FetchLike = () => Promise.reject(Object.assign(new Error("timed out"), { name: "TimeoutError" }));
    expect(await new WhatsappAdapter(timeout).send(MSG, CFG, KEY)).toEqual({ ok: false, retry: true, error: "timeout" });
    const boom: FetchLike = () => Promise.reject(new Error(`connect failed for ${KEY}`));
    const r = await new WhatsappAdapter(boom).send(MSG, CFG, KEY);
    expect(r).toEqual({ ok: false, retry: true, error: "request failed" });
    expect(JSON.stringify(r)).not.toContain(KEY);
  });

  it("the transport refuses anything but https and never retries a config error", async () => {
    const r = await postJson(stub(200), "http://graph.facebook.com/v20.0/1/messages", {}, "{}");
    expect(r).toEqual({ error: "https only" });
    expect(await new WhatsappAdapter(stub(200, { messages: [{ id: "wamid.9" }] })).send(MSG, CFG, KEY)).toMatchObject({ ok: true, id: "wamid.9" });
  });

  it("the engine factory shape sends through the same core", async () => {
    const calls: Call[] = [];
    const a = whatsappAdapter(stub(200, { messages: [{ id: "wamid.2" }] }, calls));
    expect(a.channel).toBe("whatsapp");
    expect(a.maxText).toBe(1000);
    expect(a.validateSecret(KEY)).toBeNull();
    expect(await a.send(MSG, { sender: "1234567890" }, KEY)).toMatchObject({ ok: true, id: "wamid.2" });
    expect(calls[0]!.url).toBe("https://graph.facebook.com/v20.0/1234567890/messages");
  });
});

describe("the key", () => {
  it("checks the shape of the access token", () => {
    const a = new WhatsappAdapter(stub(200));
    expect(a.validateSecret(KEY)).toBeNull();
    expect(a.validateSecret("short")).not.toBeNull();
    expect(a.validateSecret("has space in it 1234567890")).not.toBeNull();
    expect(a.validateSecret("")).not.toBeNull();
  });
});

describe("validate(cfg): the settings errors shown on save", () => {
  it("accepts a complete config and a config saved while off with no sender yet", () => {
    const a = new WhatsappAdapter(stub(200));
    expect(a.validate(CFG)).toBeNull();
    expect(a.validate({ ...CFG, provider: "default" })).toBeNull();
    expect(a.validate({ ...CFG, sender: "" })).toBeNull();
  });

  it("refuses a wrong provider, a malformed sender, bad attempts and bad backoff", () => {
    const a = new WhatsappAdapter(stub(200));
    expect(a.validate({ ...CFG, provider: "twilio" })).toMatch(/Provider/);
    expect(a.validate({ ...CFG, sender: "abc" })).toMatch(/sender/);
    expect(a.validate({ ...CFG, sender: "1234" })).toMatch(/sender/);
    expect(a.validate({ ...CFG, max_attempts: 0 })).toMatch(/Attempts/);
    expect(a.validate({ ...CFG, max_attempts: 9 })).toMatch(/Attempts/);
    expect(a.validate({ ...CFG, max_attempts: 2.5 })).toMatch(/Attempts/);
    expect(a.validate({ ...CFG, backoff_minutes: [] })).toMatch(/Backoff/);
    expect(a.validate({ ...CFG, backoff_minutes: [0] })).toMatch(/Backoff/);
    expect(a.validate({ ...CFG, backoff_minutes: [1, 2, 3, 4, 5, 6, 7, 8, 9] })).toMatch(/Backoff/);
  });

  it("refuses a template that is too long or uses an unknown placeholder", () => {
    const a = new WhatsappAdapter(stub(200));
    expect(a.validate({ ...CFG, templates: { default: "x".repeat(501) } })).toMatch(/Template default/);
    expect(a.validate({ ...CFG, templates: { default: "Hello {name}" } })).toMatch(/Template default/);
    expect(a.validate({ ...CFG, templates: { default: "{title} at {at}" } })).toBeNull();
  });
});

describe("the channel settings", () => {
  it("defaults are off, with no key, three attempts and backoff 1, 5, 30", () => {
    const d = whatsappChannelDefaults();
    expect(d).toMatchObject({ enabled: false, provider: "whatsapp-business-cloud", sender: "", has_key: false, to_recipient: false, max_attempts: 3, backoff_minutes: [1, 5, 30] });
    expect(d.templates.default).toBe("{title}\n{link}");
    expect(WHATSAPP_BUILTIN_TEMPLATES.default).toBe("{title}\n{link}");
  });

  it("a valid save has no errors; turning the channel on needs its key and sender", () => {
    const good = { ...whatsappChannelDefaults(), enabled: true, sender: "1234567890", secret: KEY, has_key: true };
    expect(validateWhatsappChannelSettings(good)).toEqual([]);
    expect(validateWhatsappChannelSettings({ ...whatsappChannelDefaults(), enabled: true, sender: "1234567890" })).toContainEqual(
      expect.stringMatching(/\/secret/),
    );
    expect(validateWhatsappChannelSettings({ ...whatsappChannelDefaults(), enabled: true, secret: KEY, has_key: true })).toContainEqual(
      expect.stringMatching(/\/sender/),
    );
    expect(validateWhatsappChannelSettings({ ...whatsappChannelDefaults(), templates: { not_a_kind: "x" } })).toContainEqual(
      expect.stringMatching(/not_a_kind/),
    );
    expect(validateWhatsappChannelSettings({ ...whatsappChannelDefaults(), templates: { default: "Hi {name}" } })).toContainEqual(
      expect.stringMatching(/Template default/),
    );
    expect(validateWhatsappChannelSettings({ ...whatsappChannelDefaults(), secret: "short" })).toContainEqual(expect.stringMatching(/\/secret/));
    expect(validateWhatsappChannelSettings({ ...whatsappChannelDefaults(), max_attempts: 9 })).toContainEqual(expect.stringMatching(/Attempts/));
  });
});

describe("the message text", () => {
  const payload = { event: "task_assigned", title: "Task assigned", link: "/tasks/1", at: "2026-12-01T09:00:00Z" };
  it("uses the template of the event, then the default, then the built-in text; a relative link gets the base address", () => {
    expect(renderWhatsappMessage({}, payload, "https://pmis.test")).toBe("Task assigned\nhttps://pmis.test/tasks/1");
    expect(renderWhatsappMessage({ default: "{title} ({event})" }, payload, undefined)).toBe("Task assigned (task_assigned)");
    expect(renderWhatsappMessage({ default: "D", task_assigned: "{title} at {at}" }, payload, undefined)).toBe("Task assigned at 2026-12-01T09:00:00Z");
  });
  it("names a record event from its register and cuts the text to 1000", () => {
    expect(renderWhatsappMessage({}, { event: "record_created", register_key: "issues" }, undefined)).toBe("issues: record_created");
    const cut = renderWhatsappMessage({ default: "x".repeat(1500) }, payload, undefined);
    expect(cut).toHaveLength(1000);
    expect(cut.endsWith("…")).toBe(true);
  });
  it("the preview shows sample values and cuts to the channel limit", () => {
    expect(whatsappTemplatePreview("{title} ({event})")).toBe("Task T-102 assigned (task_assigned)");
    expect(whatsappTemplatePreview("")).toBe("Task T-102 assigned\nhttps://pmis.example/tasks/T-102");
    expect(whatsappTemplatePreview("y".repeat(1500))).toHaveLength(1000);
  });
  it("checks the shape of a recipient", () => {
    expect(recipientOkWhatsapp("+218910000000")).toBe(true);
    expect(recipientOkWhatsapp("0910000000")).toBe(false);
    expect(recipientOkWhatsapp("+21891")).toBe(false);
  });
});

describe("the inert gate", () => {
  it("sends only when the master switch is on AND the channel is enabled AND the channel has a key", () => {
    const on = { masterEnabled: true, channelEnabled: true, hasKey: true };
    expect(shouldSendWhatsapp(on)).toBe(true);
    expect(shouldSendWhatsapp({ ...on, masterEnabled: false })).toBe(false);
    expect(shouldSendWhatsapp({ ...on, channelEnabled: false })).toBe(false);
    expect(shouldSendWhatsapp({ ...on, hasKey: false })).toBe(false);
  });
});

describe("the registry plug", () => {
  it("registers under the channel key and sends through the registry", async () => {
    const adapters = new Map<string, ProviderAdapter>();
    const registry = { register: (a: ProviderAdapter) => adapters.set(a.channel, a) };
    const a = registerWhatsappAdapter(registry, stub(200, { messages: [{ id: "wamid.3" }] }));
    expect(a.channel).toBe("whatsapp");
    expect(adapters.get("whatsapp")).toBe(a);
    const got = adapters.get("whatsapp")!;
    expect(await got.send(MSG, CFG, KEY)).toMatchObject({ ok: true, id: "wamid.3" });
  });
});
