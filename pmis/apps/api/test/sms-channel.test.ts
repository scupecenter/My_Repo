import { describe, expect, it } from "vitest";
import {
  SMS_CHANNEL_DEFAULTS,
  SMS_DEFAULT_TEMPLATE,
  SMS_MAX_TEXT,
  classifySms,
  createSmsAdapter,
  registerSmsAdapter,
  renderSmsText,
  smsRecipientOk,
  smsSendable,
  validateSmsConfig,
  validateSmsSecret,
  type SmsChannelConfig,
  type SmsFetchLike,
} from "../src/notifications/sms.adapter";

/** SMS channel adapter against a stubbed fetch (request shape, answer mapping, retry or dead, quiet hold by the worker, template cut). No network, no database. */
type Call = { url: string; init: Parameters<SmsFetchLike>[1] };
function stub(status: number, body: unknown = {}, calls: Call[] = []): SmsFetchLike {
  return (url, init) => {
    calls.push({ url, init });
    return Promise.resolve({ status, json: () => Promise.resolve(body) });
  };
}
const TWILIO_KEY = "ACabcdef12345678:token1234567890";
const VONAGE_KEY = "a1b2c3d4:secret1234567890";
const good = (over: Partial<SmsChannelConfig> = {}): SmsChannelConfig => ({ ...SMS_CHANNEL_DEFAULTS, ...over });

describe("answer mapping", () => {
  it("2xx is ok, 408 429 and 5xx are tried again, other answers are permanent", () => {
    expect(classifySms(200)).toEqual({ ok: true, retry: false });
    expect(classifySms(201)).toEqual({ ok: true, retry: false });
    expect(classifySms(429)).toEqual({ ok: false, retry: true });
    expect(classifySms(503)).toEqual({ ok: false, retry: true });
    expect(classifySms(408)).toEqual({ ok: false, retry: true });
    expect(classifySms(400)).toEqual({ ok: false, retry: false });
    expect(classifySms(401)).toEqual({ ok: false, retry: false });
  });
});

describe("twilio provider (default)", () => {
  it("posts a form with basic authentication from ACCOUNT:TOKEN", async () => {
    const calls: Call[] = [];
    const a = createSmsAdapter(stub(201, { sid: "SM1" }, calls));
    expect(a.channel).toBe("sms");
    expect(a.maxText).toBe(480);
    expect(validateSmsSecret("twilio", TWILIO_KEY)).toBeNull();
    expect(validateSmsSecret("twilio", "no-colon")).not.toBeNull();
    const r = await a.send({ to: "+218910000000", text: "Hi there", key: "k" }, good({ sender: "+15005550006" }), TWILIO_KEY);
    expect(r).toMatchObject({ ok: true, id: "SM1" });
    expect(calls[0]!.url).toBe("https://api.twilio.com/2010-04-01/Accounts/ACabcdef12345678/Messages.json");
    expect(calls[0]!.init.headers.authorization).toBe(`Basic ${Buffer.from(TWILIO_KEY).toString("base64")}`);
    expect(calls[0]!.init.redirect).toBe("manual");
    const form = new URLSearchParams(calls[0]!.init.body);
    expect([form.get("To"), form.get("From"), form.get("Body")]).toEqual(["+218910000000", "+15005550006", "Hi there"]);
  });

  it("the stored provider `default` sends the same request as `twilio`", async () => {
    const calls: Call[] = [];
    const a = createSmsAdapter(stub(201, { sid: "SM2" }, calls));
    const r = await a.send({ to: "+218910000000", text: "Hi", key: "k" }, good({ provider: "default", sender: "+15005550006" }), TWILIO_KEY);
    expect(r).toMatchObject({ ok: true, id: "SM2" });
    expect(calls[0]!.url).toContain("api.twilio.com");
  });

  it("a wrong key is permanent, a busy provider is tried again, and no error text holds the key", async () => {
    const a = createSmsAdapter(stub(401));
    const dead = await a.send({ to: "+218910000000", text: "x", key: "k" }, good({ sender: "+15005550006" }), TWILIO_KEY);
    expect(dead).toMatchObject({ ok: false, retry: false, http: 401 });
    const busy = await createSmsAdapter(stub(429)).send({ to: "+218910000000", text: "x", key: "k" }, good({ sender: "+15005550006" }), TWILIO_KEY);
    expect(busy).toMatchObject({ ok: false, retry: true });
    const gone = await createSmsAdapter(stub(500)).send({ to: "+218910000000", text: "x", key: "k" }, good({ sender: "+15005550006" }), TWILIO_KEY);
    expect(gone).toMatchObject({ ok: false, retry: true, http: 500 });
    expect(JSON.stringify([dead, busy, gone])).not.toContain(TWILIO_KEY);
    expect(JSON.stringify([dead, busy, gone])).not.toContain("token1234567890");
  });

  it("a bad recipient and a missing sender or key are dead at once and never reach the network", async () => {
    const calls: Call[] = [];
    const a = createSmsAdapter(stub(201, { sid: "SM9" }, calls));
    expect(await a.send({ to: "0910000000", text: "x", key: "k" }, good({ sender: "+15005550006" }), TWILIO_KEY)).toMatchObject({
      ok: false,
      retry: false,
      error: "recipient not valid",
    });
    expect(await a.send({ to: "+218910000000", text: "x", key: "k" }, good({ sender: "" }), TWILIO_KEY)).toMatchObject({
      ok: false,
      retry: false,
      error: "sender not set",
    });
    expect(await a.send({ to: "+218910000000", text: "x", key: "k" }, good({ sender: "+15005550006" }), "")).toMatchObject({
      ok: false,
      retry: false,
      error: "no key",
    });
    expect(calls).toHaveLength(0);
  });
});

describe("vonage provider", () => {
  it("posts JSON with basic authentication and returns the provider message id", async () => {
    const calls: Call[] = [];
    const a = createSmsAdapter(stub(200, { messages: [{ status: "0", "message-id": "0A0000001234567" }] }, calls));
    expect(validateSmsSecret("vonage", VONAGE_KEY)).toBeNull();
    expect(validateSmsSecret("vonage", "no-colon")).not.toBeNull();
    const r = await a.send(
      { to: "+218910000000", text: "Hi there", key: "k" },
      good({ provider: "vonage", sender: "+15005550006" }),
      VONAGE_KEY,
    );
    expect(r).toMatchObject({ ok: true, id: "0A0000001234567" });
    expect(calls[0]!.url).toBe("https://rest.nexmo.com/sms/json");
    expect(calls[0]!.init.headers.authorization).toBe(`Basic ${Buffer.from(VONAGE_KEY).toString("base64")}`);
    expect(JSON.parse(calls[0]!.init.body)).toEqual({ from: "+15005550006", to: "+218910000000", text: "Hi there" });
    expect(JSON.stringify(r)).not.toContain(VONAGE_KEY);
  });

  it("a throttled message is tried again, a wrong key is dead at once", async () => {
    const cfg = good({ provider: "vonage", sender: "+15005550006" });
    const throttled = await createSmsAdapter(stub(200, { messages: [{ status: "1", "error-text": "Throttled" }] })).send(
      { to: "+218910000000", text: "x", key: "k" },
      cfg,
      VONAGE_KEY,
    );
    expect(throttled).toMatchObject({ ok: false, retry: true });
    const wrongKey = await createSmsAdapter(stub(200, { messages: [{ status: "4", "error-text": "Bad credentials" }] })).send(
      { to: "+218910000000", text: "x", key: "k" },
      cfg,
      VONAGE_KEY,
    );
    expect(wrongKey).toMatchObject({ ok: false, retry: false });
    expect(JSON.stringify([throttled, wrongKey])).not.toContain(VONAGE_KEY);
  });
});

describe("a network failure", () => {
  it("is tried again and says only that the request failed, with no key in the error", async () => {
    const boom: SmsFetchLike = () => Promise.reject(new Error(`connect failed for ${TWILIO_KEY}`));
    const r = await createSmsAdapter(boom).send({ to: "+218910000000", text: "x", key: "k" }, good({ sender: "+15005550006" }), TWILIO_KEY);
    expect(r).toEqual({ ok: false, retry: true, error: "request failed" });
    const timeout: SmsFetchLike = () => {
      const e = new Error("timed out");
      e.name = "TimeoutError";
      return Promise.reject(e);
    };
    const t = await createSmsAdapter(timeout).send({ to: "+218910000000", text: "x", key: "k" }, good({ sender: "+15005550006" }), TWILIO_KEY);
    expect(t).toEqual({ ok: false, retry: true, error: "timeout" });
  });
});

describe("validate (settings errors shown on save)", () => {
  it("accepts a complete config and the seeded defaults", () => {
    expect(validateSmsConfig(good({ provider: "twilio", sender: "+15005550006" }))).toBeNull();
    expect(validateSmsConfig(good({ provider: "vonage", sender: "ShamPMIS" }))).toBeNull();
    expect(validateSmsConfig(SMS_CHANNEL_DEFAULTS)).toBeNull();
  });

  it("reports an unknown provider, a bad sender, and bad retry settings", () => {
    expect(validateSmsConfig(good({ provider: "other" }))).not.toBeNull();
    expect(validateSmsConfig(good({ sender: "ab" }))).not.toBeNull();
    expect(validateSmsConfig(good({ sender: "toolong sender name" }))).not.toBeNull();
    expect(validateSmsConfig(good({ max_attempts: 0 }))).not.toBeNull();
    expect(validateSmsConfig(good({ max_attempts: 9 }))).not.toBeNull();
    expect(validateSmsConfig(good({ backoff_minutes: [] }))).not.toBeNull();
    expect(validateSmsConfig(good({ backoff_minutes: [0] }))).not.toBeNull();
    expect(validateSmsConfig(good({ backoff_minutes: [1, 5, 30, 60, 120, 240, 480, 960, 1440] }))).not.toBeNull();
    expect(validateSmsConfig(good({ backoff_minutes: [2000] }))).not.toBeNull();
  });

  it("reports a bad template placeholder, name, or length", () => {
    expect(validateSmsConfig(good({ templates: { default: "Hello {name}" } }))).not.toBeNull();
    expect(validateSmsConfig(good({ templates: { "Bad Name": "Hi" } }))).not.toBeNull();
    expect(validateSmsConfig(good({ templates: { default: "x".repeat(501) } }))).not.toBeNull();
    expect(validateSmsConfig(good({ templates: { default: "{title} {event} {link} {at}" } }))).toBeNull();
  });
});

describe("the message text", () => {
  const payload = { event: "task_assigned", title: "Task assigned", link: "/tasks/1", at: "2026-12-01T09:00:00Z" };
  it("uses the template of the event, then the default, then the built-in text; a relative link gets the base address", () => {
    expect(renderSmsText({}, payload, "https://pmis.test")).toBe("Task assigned\nhttps://pmis.test/tasks/1");
    expect(renderSmsText({ default: "{title} ({event})" }, payload, undefined)).toBe("Task assigned (task_assigned)");
    expect(renderSmsText({ default: "D", task_assigned: "{title} at {at}" }, payload, undefined)).toBe("Task assigned at 2026-12-01T09:00:00Z");
    expect(renderSmsText({}, { event: "record_created", register_key: "issues" }, undefined)).toBe("issues: record_created");
  });

  it("cuts the text to the SMS limit of 480 characters", () => {
    expect(renderSmsText({ default: "x".repeat(600) }, payload, undefined)).toHaveLength(SMS_MAX_TEXT);
    expect(renderSmsText({ default: "x".repeat(600) }, payload, undefined).endsWith("…")).toBe(true);
    expect(SMS_DEFAULT_TEMPLATE).toBe("{title}\n{link}");
  });

  it("checks the shape of a recipient", () => {
    expect(smsRecipientOk("+218910000000")).toBe(true);
    expect(smsRecipientOk("0910000000")).toBe(false);
    expect(smsRecipientOk("+1")).toBe(false);
  });
});

describe("inert when unconfigured", () => {
  it("sends nothing while the channel is off, keyless, or missing — no error, no fetch", () => {
    expect(smsSendable(null)).toBe(false);
    expect(smsSendable({ enabled: false, has_key: true })).toBe(false);
    expect(smsSendable({ enabled: true, has_key: false })).toBe(false);
    expect(smsSendable({ enabled: true, has_key: true })).toBe(true);
  });
});

describe("registry", () => {
  it("registers under the channel key `sms`", () => {
    const seen: unknown[] = [];
    registerSmsAdapter({ register: (a) => seen.push(a) });
    expect((seen[0] as { channel: string }).channel).toBe("sms");
    expect((seen[0] as { maxText: number }).maxText).toBe(480);
  });
});
