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
