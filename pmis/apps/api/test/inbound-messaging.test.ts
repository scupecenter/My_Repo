import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import {
  inboundCommand, parseSmsInbound, parseTelegramUpdate, parseWhatsappWebhook,
  smppPdu, smppParseHeader, telegramSecretOk, whatsappSignatureOk,
} from "../src/notifications/inbound-messaging.rules";

/** Package 45 acceptance, pure layer. */
describe("inbound messaging 45", () => {
  it("WhatsApp signature verifies and statuses/replies parse", () => {
    const body = JSON.stringify({ entry: [{ changes: [{ value: {
      messages: [{ id: "wamid.1", from: "+218900000000", type: "text", text: { body: "ACK T-42" } }],
      statuses: [{ id: "wamid.0", status: "delivered", recipient_id: "+218900000000" }],
    } }] }] });
    const sig = "sha256=" + createHmac("sha256", "app-secret").update(body).digest("hex");
    expect(whatsappSignatureOk("app-secret", body, sig)).toBe(true);
    expect(whatsappSignatureOk("wrong", body, sig)).toBe(false);
    const parsed = parseWhatsappWebhook(JSON.parse(body));
    expect(parsed.messages[0]?.command).toBe("ack");
    expect(parsed.messages[0]?.ref).toBe("T-42");
    expect(parsed.statuses[0]?.status).toBe("delivered");
  });
  it("Telegram secret token and update parse", () => {
    expect(telegramSecretOk("tok", "tok")).toBe(true);
    expect(telegramSecretOk("tok", "no")).toBe(false);
    const m = parseTelegramUpdate({ update_id: 9, message: {
      message_id: 5, chat: { id: 123, type: "private" }, from: { id: 777 }, text: "STATUS P-7",
    } });
    expect(m?.command).toBe("status");
    expect(m?.ref).toBe("P-7");
    expect(m?.from).toBe("777"); // the sending user, never the chat
  });
  it("SMS inbound and command grammar link to ticket/permit/register", () => {
    const m = parseSmsInbound({ from: "+218900000000", text: "DONE WO-100", message_id: "s1" });
    expect(m.command).toBe("done");
    expect(inboundCommand("hello there").command).toBe("reply");
  });
  it("SMPP PDU encode/parse round-trips header", () => {
    const pdu = smppPdu(0x00000004, 7, Buffer.from("hello\0"));
    const head = smppParseHeader(pdu);
    expect(head.commandId).toBe(4);
    expect(head.sequence).toBe(7);
    expect(head.length).toBe(pdu.length);
  });
});

import {
  inboundFingerprint, parseDeliverSm, smppBindTransceiver, smppCstring,
} from "../src/notifications/inbound-messaging.rules";
import { SmppClient } from "../src/notifications/smpp-client";
import { createServer } from "node:net";

describe("inbound messaging 45 completion", () => {
  it("command grammar accepts full ticket references", () => {
    expect(inboundCommand("ACK TKT-2026-0042")).toEqual({ command: "ack", ref: "TKT-2026-0042" });
    expect(inboundCommand("APPROVE PRM-17")).toEqual({ command: "approve", ref: "PRM-17" });
  });
  it("bind_transceiver PDU carries system id and password as cstrings", () => {
    const pdu = smppBindTransceiver(1, "sys1", "pw-secret");
    const head = smppParseHeader(pdu);
    expect(head.commandId).toBe(0x00000009);
    expect(pdu.subarray(16).includes(Buffer.from("sys1\0pw-secret\0"))).toBe(true);
    expect(() => smppCstring("a\0b")).toThrow(/never truncated/);
    expect(() => smppCstring("x".repeat(65))).toThrow(/never truncated/);
  });
  it("deliver_sm parses source and short message", () => {
    const body = Buffer.concat([
      Buffer.from("svc\0"), Buffer.from([1, 1]), Buffer.from("+218900000000\0"),
      Buffer.from([1, 1]), Buffer.from("2775\0"), Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0]),
      Buffer.from([17]), Buffer.from("ACK TKT-2026-0042"),
    ]);
    const msg = parseDeliverSm(smppPdu(0x00000005, 9, body));
    expect(msg.from).toBe("+218900000000");
    expect(msg.text).toBe("ACK TKT-2026-0042");
    expect(msg.command).toBe("ack");
  });
  it("fingerprint changes with any config or secret change, rotation included", () => {
    const a = inboundFingerprint({ enabled: false, smpp_host: "smsc.example" }, { smpp_password: "digest-1" });
    const b = inboundFingerprint({ enabled: false, smpp_host: "other.example" }, { smpp_password: "digest-1" });
    const c = inboundFingerprint({ enabled: false, smpp_host: "smsc.example" }, {});
    const rotated = inboundFingerprint({ enabled: false, smpp_host: "smsc.example" }, { smpp_password: "digest-2" });
    expect(a).not.toBe(b); expect(a).not.toBe(c); expect(a).not.toBe(rotated);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
  it("SMPP client really binds, enquire_links and unbinds against a live socket", async () => {
    const seen: number[] = [];
    const server = createServer((sock) => {
      sock.on("data", (chunk: Buffer) => {
        let off = 0;
        while (off + 16 <= chunk.length) {
          const len = chunk.readUInt32BE(off); const cmd = chunk.readUInt32BE(off + 4);
          const seq = chunk.readUInt32BE(off + 12); seen.push(cmd);
          const resp = Buffer.alloc(17);
          resp.writeUInt32BE(17, 0); resp.writeUInt32BE((cmd | 0x80000000) >>> 0, 4);
          resp.writeUInt32BE(0, 8); resp.writeUInt32BE(seq, 12);
          sock.write(resp); off += len;
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      const client = new SmppClient({ host: "127.0.0.1", port, systemId: "sys1", password: "pw", allowLoopbackForTest: true });
      await client.bind();
      await client.enquireLink();
      await client.unbind();
      expect(seen).toEqual([0x00000009, 0x00000015, 0x00000006]);
    } finally { server.close(); }
  });
  it("SMPP client refuses a bind the SMSC rejects", async () => {
    const server = createServer((sock) => {
      sock.once("data", (chunk: Buffer) => {
        const resp = Buffer.alloc(17);
        resp.writeUInt32BE(17, 0); resp.writeUInt32BE(0x80000009, 4);
        resp.writeUInt32BE(0x0000000d, 8); resp.writeUInt32BE(chunk.readUInt32BE(12), 12);
        sock.write(resp);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      const client = new SmppClient({ host: "127.0.0.1", port, systemId: "sys1", password: "bad", allowLoopbackForTest: true });
      await expect(client.bind()).rejects.toThrow(/bind refused/);
    } finally { server.close(); }
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  inboundConfig, inboundConfigError, inboundTestFresh, senderMapError,
} from "../src/notifications/inbound-messaging.rules";
import { smppAddressBlocked } from "../src/notifications/smpp-client";

describe("inbound messaging 45 review repairs", () => {
  it("Telegram edited, group and bot messages never drive a command", () => {
    const base = { message_id: 5, chat: { id: 1, type: "private" }, from: { id: 7 }, text: "APPROVE P-7" };
    expect(parseTelegramUpdate({ update_id: 1, edited_message: base })).toBeNull();
    expect(parseTelegramUpdate({ update_id: 2, message: { ...base, chat: { id: -9, type: "supergroup" } } })).toBeNull();
    expect(parseTelegramUpdate({ update_id: 3, message: { ...base, from: { id: 7, is_bot: true } } })).toBeNull();
  });
  it("WhatsApp records non-text as a reply and captures the destination phone number id", () => {
    const parsed = parseWhatsappWebhook({ entry: [{ changes: [{ value: {
      metadata: { phone_number_id: "12345" },
      messages: [
        { id: "w1", from: "2189", type: "image", image: {} },
        { id: "w2", from: "2189", type: "text", text: { body: "ACK T-1" } },
        { id: "", from: "2189", type: "text", text: { body: "ACK T-2" } },
      ],
    } }] }] });
    expect(parsed.messages).toHaveLength(2);
    expect(parsed.messages[0]?.command).toBe("reply");
    expect(parsed.messages[0]?.text).toBe("[image]");
    expect(parsed.messages[1]?.to).toBe("12345");
  });
  it("sender map refuses conflicts, duplicates and non-uuid users", () => {
    const u1 = "11111111-1111-4111-8111-111111111111";
    const u2 = "22222222-2222-4222-8222-222222222222";
    expect(senderMapError([{ channel: "sms", from: "+1", user_id: u1 }])).toBeNull();
    expect(senderMapError([
      { channel: "sms", from: "+1", user_id: u1 },
      { channel: "sms", from: "+1", user_id: u2 },
    ])).toMatch(/conflict/);
    expect(senderMapError([{ channel: "sms", from: "+1", user_id: "not-a-uuid" }])).toMatch(/uuid/);
    expect(senderMapError([{ channel: "pigeon", from: "+1", user_id: u1 }])).toMatch(/channel/);
  });
  it("config validation refuses a bad port, host and phone id instead of coercing", () => {
    expect(inboundConfigError({ smpp_port: 70000 }, inboundConfig({ smpp_port: 70000 }))).toMatch(/smpp_port/);
    expect(inboundConfigError({}, inboundConfig({ smpp_host: "https://smsc.example" }))).toMatch(/smpp_host/);
    expect(inboundConfigError({}, inboundConfig({ whatsapp_phone_number_id: "abc" }))).toMatch(/digits/);
    expect(inboundConfigError({}, inboundConfig({ smpp_host: "smsc.example", smpp_port: 2775 }))).toBeNull();
  });
  it("SMPP address guard blocks loopback in every spelling and metadata ranges", () => {
    for (const addr of ["127.0.0.1", "::1", "0:0:0:0:0:0:0:1", "::ffff:127.0.0.1",
      "::ffff:7f00:1", "169.254.169.254", "fe80::1", "ff02::1", "::", "100.64.0.1"]) {
      expect(smppAddressBlocked(addr), addr).toBe(true);
    }
    expect(smppAddressBlocked("203.0.113.9")).toBe(true);
    expect(smppAddressBlocked("8.8.8.8")).toBe(false);
    expect(smppAddressBlocked("192.168.1.10")).toBe(false); // customer LAN SMSC
    expect(smppAddressBlocked("127.0.0.1", true)).toBe(false);
  });
  it("deliver_sm decodes UCS2, prefers receipted_message_id and refuses truncation", () => {
    const text = Buffer.from("ACK T-9", "utf16le");
    const ucs2 = Buffer.alloc(text.length);
    for (let i = 0; i + 1 < text.length; i += 2) { ucs2[i] = text[i + 1]!; ucs2[i + 1] = text[i]!; }
    const tlv = Buffer.concat([Buffer.from([0x00, 0x1e, 0x00, 0x04]), Buffer.from("r-42")]);
    const body = Buffer.concat([
      Buffer.from("svc\0"), Buffer.from([1, 1]), Buffer.from("+2189\0"),
      Buffer.from([1, 1]), Buffer.from("2775\0"),
      Buffer.from([0, 0, 0, 0, 0, 0, 0, 8, 0]), Buffer.from([ucs2.length]), ucs2, tlv,
    ]);
    const msg = parseDeliverSm(smppPdu(0x00000005, 3, body));
    expect(msg.text).toBe("ACK T-9");
    expect(msg.provider_message_id).toBe("smpp:receipt:r-42");
    const truncated = smppPdu(0x00000005, 3, body.subarray(0, body.length - 6));
    expect(() => parseDeliverSm(truncated)).toThrow();
  });
  it("deliver_sm_resp carries ESME_RSYSERR when the recorder refuses", async () => {
    const server = createServer((sock) => {
      sock.once("data", (chunk: Buffer) => {
        const seq = chunk.readUInt32BE(12);
        const bindResp = Buffer.alloc(17);
        bindResp.writeUInt32BE(17, 0); bindResp.writeUInt32BE(0x80000009, 4);
        bindResp.writeUInt32BE(0, 8); bindResp.writeUInt32BE(seq, 12);
        const deliverBody = Buffer.concat([
          Buffer.from("\0"), Buffer.from([1, 1]), Buffer.from("+2189\0"),
          Buffer.from([1, 1]), Buffer.from("2775\0"),
          Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0]),
          Buffer.from([7]), Buffer.from("ACK T-1"),
        ]);
        sock.write(Buffer.concat([bindResp, smppPdu(0x00000005, 44, deliverBody)]));
        sock.once("data", (resp: Buffer) => {
          expect(resp.readUInt32BE(4)).toBe(0x80000005);
          expect(resp.readUInt32BE(8)).toBe(0x00000008);
          expect(resp.readUInt32BE(12)).toBe(44);
          sock.end();
        });
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      const client = new SmppClient({
        host: "127.0.0.1", port, systemId: "sys1", password: "pw", allowLoopbackForTest: true,
        onDeliver: async () => { throw new Error("recorder down"); },
      });
      await client.bind();
      await new Promise((r) => setTimeout(r, 100));
      await client.unbind().catch(() => undefined);
    } finally { server.close(); }
  });
  it("migration: FORCE RLS, one outbox emit door, no direct outbox row, OFF default", () => {
    const sql = readFileSync(
      join(__dirname, "..", "prisma", "migrations", "202701021529_inbound_messaging", "migration.sql"), "utf8");
    expect(sql).not.toContain("CREATE TABLE IF NOT EXISTS public.inbound_secrets");
    expect(sql).toContain("DROP TABLE IF EXISTS public.inbound_secrets");
    expect(sql).toContain("public.intfw_connections");
    expect(sql).toContain("inbound_vault_secret_set");
    expect(sql).toContain("ALTER TABLE public.inbound_messages FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("automation_emit_event('notifications', 'inbound_' || v_command");
    expect(sql).not.toContain("INSERT INTO public.automation_event_outbox");
    expect(sql).not.toContain("subject_key");
    expect(sql).toContain('{"enabled":false');
    expect(sql).toContain("inbound_config_save_with_secrets");
    expect(sql).toContain("mapped_user_id uuid REFERENCES public.users(id)");
  });
});

describe("inbound messaging 45 union repairs", () => {
  it("Test Connection freshness is 24 hours", () => {
    const now = Date.parse("2026-12-27T12:00:00Z");
    expect(inboundTestFresh({ fingerprint: "x", ok: true, at: "2026-12-27T11:00:00Z" }, now)).toBe(true);
    expect(inboundTestFresh({ fingerprint: "x", ok: true, at: "2026-12-26T11:59:59Z" }, now)).toBe(false);
    expect(inboundTestFresh({ fingerprint: "x", ok: false, at: "2026-12-27T11:00:00Z" }, now)).toBe(false);
    expect(inboundTestFresh(null, now)).toBe(false);
  });
  it("ref_fields field mapping accepts custom fields and refuses bad names", () => {
    expect(inboundConfig({ ref_fields: ["ref", "custom_ticket_no"] }).ref_fields)
      .toEqual(["ref", "custom_ticket_no"]);
    expect(inboundConfig({}).ref_fields).toContain("ticket_ref");
    expect(inboundConfigError({ ref_fields: ["Ref; DROP"] }, inboundConfig({}))).toMatch(/ref_fields/);
    expect(inboundConfigError({ ref_fields: [] }, inboundConfig({}))).toMatch(/ref_fields/);
    const a = inboundFingerprint({ ref_fields: ["ref"] }, {});
    const b = inboundFingerprint({ ref_fields: ["ref", "custom_ticket_no"] }, {});
    expect(a).not.toBe(b);
  });
  it("smpp_tls parses, validates and binds the fingerprint", () => {
    expect(inboundConfig({ smpp_tls: true }).smpp_tls).toBe(true);
    expect(inboundConfig({}).smpp_tls).toBe(false);
    expect(inboundConfigError({ smpp_tls: "yes" }, inboundConfig({}))).toMatch(/smpp_tls/);
    const plain = inboundFingerprint({ smpp_host: "smsc.example", smpp_tls: false }, {});
    const tls = inboundFingerprint({ smpp_host: "smsc.example", smpp_tls: true }, {});
    expect(plain).not.toBe(tls);
  });
  it("SMPP TLS mode opens with a TLS ClientHello, never a plain bind", async () => {
    let first = -1;
    const server = createServer((sock) => {
      sock.once("data", (chunk: Buffer) => { first = chunk[0] ?? -1; sock.destroy(); });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    try {
      const client = new SmppClient({
        host: "127.0.0.1", port, tls: true, systemId: "sys1", password: "pw",
        allowLoopbackForTest: true, timeoutMs: 3000,
      });
      await expect(client.bind()).rejects.toThrow(/TLS|timed out/);
      expect(first).toBe(0x16); // TLS handshake record, not an SMPP PDU
    } finally { server.close(); }
  });
  it("WhatsApp button reply title may drive a command", () => {
    const parsed = parseWhatsappWebhook({ entry: [{ changes: [{ value: {
      messages: [{ id: "w9", from: "2189", type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: "ack", title: "ACK T-5" } } }],
    } }] }] });
    expect(parsed.messages[0]?.command).toBe("ack");
    expect(parsed.messages[0]?.ref).toBe("T-5");
  });
});

describe("inbound messaging 45 surface sync", () => {
  const read = (rel: string) => readFileSync(join(__dirname, rel), "utf8");
  it("DB triggers guard the settings door and terminal message states", () => {
    const sql = read("../prisma/migrations/202701021529_inbound_messaging/migration.sql");
    const mirror = read("../../../db/sql/202701021529_inbound_messaging.sql");
    expect(mirror).toBe(sql);
    expect(sql).toContain("CREATE TRIGGER inbound_settings_guard");
    expect(sql).toContain("CREATE TRIGGER inbound_messages_guard");
    expect(sql).toContain("inbound_settings_guard_fn");
    expect(sql).toContain("inbound_messages_guard_fn");
  });
  it("settings registry declares web, mobile and report consumers", () => {
    const sql = read("../prisma/migrations/202701021529_inbound_messaging/migration.sql");
    expect(sql).toContain('"surface":"mobile"');
    expect(sql).toContain('"surface":"report"');
    expect(sql).toContain('"surface":"web"');
  });
  it("relations-map carries the inbound FKs", () => {
    const map = read("../../../docs/reference/relations-map.md");
    expect(map).toContain("`inbound_messages` (register_record_id)");
    expect(map).toContain("`inbound_messages` (mapped_user_id)");
  });
  it("settings screen shows the webhook callback paths in both languages", () => {
    const screen = read("../../web/src/components/InboundMessaging.tsx");
    expect(screen).toContain("INBOUND_MESSAGING_ENDPOINTS.whatsappWebhook");
    expect(screen).toContain("INBOUND_MESSAGING_ENDPOINTS.telegramWebhook");
    expect(screen).toContain("INBOUND_MESSAGING_ENDPOINTS.smsWebhook");
    const surface = read("../../connectmobile/src/inbound-messaging.ts");
    expect(surface).toContain("/notifications/inbound/whatsapp");
    expect(surface).toContain("/notifications/inbound/telegram");
    expect(surface).toContain("/notifications/inbound/sms");
    for (const lang of ["en", "ar"]) {
      const i18n = JSON.parse(read(`../../web/src/i18n/${lang}.json`)) as Record<string, string>;
      expect(i18n["inboundmsg.webhooks"]).toBeTruthy();
      expect(i18n["inboundmsg.webhooks_note"]).toBeTruthy();
    }
  });
});
