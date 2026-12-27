import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Package 45 (carrier #3887): two-way inbound for WhatsApp, Telegram and
 * SMS with a local SMPP bind. Pure protocol layer: signature/secret
 * verification, replies, commands and delivery statuses parsed into one
 * inbound envelope linked to the local ticket/permit/register reference,
 * idempotent by provider message id. Outbound stays package 16; secrets
 * sealed in Settings, zero env, OFF by default.
 */
export type InboundCommand = "ack" | "done" | "status" | "approve" | "reject" | "reply";
export interface InboundMessage {
  channel: "whatsapp" | "telegram" | "sms" | "smpp";
  provider_message_id: string;
  from: string;
  text: string;
  command: InboundCommand;
  ref: string | null;
}
export interface DeliveryStatus { provider_message_id: string; status: string; recipient: string }

const COMMANDS: Record<string, InboundCommand> = {
  ack: "ack", done: "done", status: "status", approve: "approve", reject: "reject",
};

export function inboundCommand(text: string): { command: InboundCommand; ref: string | null } {
  const m = /^\s*(ack|done|status|approve|reject)\b\s*([A-Za-z]+-[0-9]+)?/i.exec(text);
  if (!m) return { command: "reply", ref: null };
  return { command: COMMANDS[(m[1] ?? "").toLowerCase()] ?? "reply", ref: m[2]?.toUpperCase() ?? null };
}

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a); const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** WhatsApp Cloud API: X-Hub-Signature-256 over the raw body. */
export function whatsappSignatureOk(appSecret: string, rawBody: string, signature: string): boolean {
  if (!appSecret || !signature.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex");
  return safeEqualHex(signature.slice(7).toLowerCase(), expected);
}

export function parseWhatsappWebhook(payload: Record<string, unknown>): { messages: InboundMessage[]; statuses: DeliveryStatus[] } {
  const messages: InboundMessage[] = []; const statuses: DeliveryStatus[] = [];
  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  for (const entry of entries as Record<string, unknown>[]) {
    for (const change of (Array.isArray(entry.changes) ? entry.changes : []) as Record<string, unknown>[]) {
      const value = (change.value ?? {}) as Record<string, unknown>;
      for (const msg of (Array.isArray(value.messages) ? value.messages : []) as Record<string, unknown>[]) {
        const text = String((msg.text as Record<string, unknown> | undefined)?.body ?? "");
        const cmd = inboundCommand(text);
        messages.push({
          channel: "whatsapp", provider_message_id: String(msg.id ?? ""),
          from: String(msg.from ?? ""), text: text.slice(0, 1000), ...cmd,
        });
      }
      for (const st of (Array.isArray(value.statuses) ? value.statuses : []) as Record<string, unknown>[]) {
        statuses.push({
          provider_message_id: String(st.id ?? ""), status: String(st.status ?? ""),
          recipient: String(st.recipient_id ?? ""),
        });
      }
    }
  }
  return { messages, statuses };
}

/** Telegram: X-Telegram-Bot-Api-Secret-Token header, constant-time. */
export function telegramSecretOk(expected: string, given: string): boolean {
  return Boolean(expected) && safeEqualHex(expected, given);
}

export function parseTelegramUpdate(update: Record<string, unknown>): InboundMessage | null {
  const msg = (update.message ?? update.edited_message) as Record<string, unknown> | undefined;
  if (!msg) return null;
  const text = String(msg.text ?? "");
  const chat = (msg.chat ?? {}) as Record<string, unknown>;
  return {
    channel: "telegram",
    provider_message_id: `tg:${String(update.update_id ?? "")}:${String(msg.message_id ?? "")}`,
    from: String(chat.id ?? ""), text: text.slice(0, 1000), ...inboundCommand(text),
  };
}

export function parseSmsInbound(raw: { from?: string; text?: string; message_id?: string }): InboundMessage {
  const text = String(raw.text ?? "");
  return {
    channel: "sms", provider_message_id: String(raw.message_id ?? ""),
    from: String(raw.from ?? ""), text: text.slice(0, 480), ...inboundCommand(text),
  };
}

/** SMPP 3.4 PDU framing (bind/submit/deliver/enquire_link share the header). */
export function smppPdu(commandId: number, sequence: number, body: Buffer): Buffer {
  const head = Buffer.alloc(16);
  head.writeUInt32BE(16 + body.length, 0);
  head.writeUInt32BE(commandId >>> 0, 4);
  head.writeUInt32BE(0, 8);
  head.writeUInt32BE(sequence >>> 0, 12);
  return Buffer.concat([head, body]);
}

export function smppParseHeader(pdu: Buffer): { length: number; commandId: number; status: number; sequence: number } {
  if (pdu.length < 16) throw new Error("SMPP PDU too short");
  return {
    length: pdu.readUInt32BE(0), commandId: pdu.readUInt32BE(4),
    status: pdu.readUInt32BE(8), sequence: pdu.readUInt32BE(12),
  };
}

export const SMPP_COMMANDS = {
  bindTransceiver: 0x00000009, submitSm: 0x00000004,
  deliverSm: 0x00000005, enquireLink: 0x00000015, unbind: 0x00000006,
} as const;
