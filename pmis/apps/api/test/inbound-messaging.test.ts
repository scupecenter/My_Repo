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
    const m = parseTelegramUpdate({ update_id: 9, message: { message_id: 5, chat: { id: 123 }, text: "STATUS P-7" } });
    expect(m?.command).toBe("status");
    expect(m?.ref).toBe("P-7");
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
    expect(smppCstring("a\0b").toString()).toBe("a\0");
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
  it("fingerprint changes with any config or secret-presence change", () => {
    const a = inboundFingerprint({ enabled: false, smpp_host: "smsc.example" }, { smpp_password: true });
    const b = inboundFingerprint({ enabled: false, smpp_host: "other.example" }, { smpp_password: true });
    const c = inboundFingerprint({ enabled: false, smpp_host: "smsc.example" }, { smpp_password: false });
    expect(a).not.toBe(b); expect(a).not.toBe(c); expect(a).toMatch(/^[0-9a-f]{64}$/);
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
