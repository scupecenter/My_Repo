import { createHash, createHmac, timingSafeEqual } from "node:crypto";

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
  const m = /^\s*(ack|done|status|approve|reject)\b\s*([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+)?/i.exec(text);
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


/** Sealed secret names (write-only, AES-256-GCM envelopes in inbound_secrets; never in settings, never returned). */
export const INBOUND_SECRET_NAMES = [
  "whatsapp_app_secret", "whatsapp_verify_token", "whatsapp_access_token",
  "telegram_secret_token", "telegram_bot_token", "sms_secret", "smpp_password",
] as const;
export type InboundSecretName = (typeof INBOUND_SECRET_NAMES)[number];

/** One admin-mapped sender: only a mapped sender may drive ACK/APPROVE on a local ticket/permit. */
export interface SenderMapping { channel: string; from: string; user_id: string }

export interface InboundConfig {
  enabled: boolean;
  smpp_host: string | null;
  smpp_port: number;
  smpp_system_id: string | null;
  whatsapp_phone_number_id: string | null;
  allow_inbound_decisions: boolean;
  sender_map: SenderMapping[];
  last_test: { fingerprint: string; ok: boolean; at: string } | null;
}

export const INBOUND_DEFAULT_CONFIG: InboundConfig = {
  enabled: false, smpp_host: null, smpp_port: 2775, smpp_system_id: null,
  whatsapp_phone_number_id: null, allow_inbound_decisions: false, sender_map: [], last_test: null,
};

/** Normalise stored settings: secret keys are dropped here so a legacy plaintext value can never be used or echoed. */
export function inboundConfig(raw: Record<string, unknown> | null | undefined): InboundConfig {
  const r = raw ?? {};
  const map = Array.isArray(r.sender_map) ? r.sender_map : [];
  return {
    enabled: r.enabled === true,
    smpp_host: typeof r.smpp_host === "string" && r.smpp_host ? r.smpp_host : null,
    smpp_port: Number.isInteger(r.smpp_port) && Number(r.smpp_port) > 0 && Number(r.smpp_port) < 65536 ? Number(r.smpp_port) : 2775,
    smpp_system_id: typeof r.smpp_system_id === "string" && r.smpp_system_id ? r.smpp_system_id : null,
    whatsapp_phone_number_id: typeof r.whatsapp_phone_number_id === "string" && r.whatsapp_phone_number_id ? r.whatsapp_phone_number_id : null,
    allow_inbound_decisions: r.allow_inbound_decisions === true,
    sender_map: map.filter((m): m is SenderMapping => {
      const x = m as Record<string, unknown>;
      return typeof x?.channel === "string" && typeof x?.from === "string" && typeof x?.user_id === "string";
    }).slice(0, 200),
    last_test: (r.last_test && typeof r.last_test === "object")
      ? (r.last_test as InboundConfig["last_test"]) : null,
  };
}

/**
 * Test fingerprint: binds a successful Test Connection to the exact config
 * and sealed-secret set it proved. Enabling requires last_test.fingerprint
 * to equal this value; any config/secret change invalidates the test.
 * Secret values never enter the fingerprint, only their presence.
 */
export function inboundFingerprint(config: Partial<InboundConfig>, hasSecret: Record<string, boolean>): string {
  const c = inboundConfig(config as Record<string, unknown>);
  const { last_test: _ignored, enabled: _enabled, ...bound } = c;
  const presence = INBOUND_SECRET_NAMES.map((n) => `${n}:${hasSecret[n] ? 1 : 0}`).join(",");
  return createHash("sha256").update(JSON.stringify(bound) + "|" + presence).digest("hex");
}

export function smppCstring(value: string): Buffer {
  const clean = String(value).replace(/\0/g, "").slice(0, 64);
  return Buffer.concat([Buffer.from(clean, "utf8"), Buffer.from([0])]);
}

/** SMPP 3.4 bind_transceiver body: system_id, password, system_type, interface_version 0x34, addr_ton, addr_npi, address_range. */
export function smppBindTransceiver(sequence: number, systemId: string, password: string, systemType = ""): Buffer {
  const body = Buffer.concat([
    smppCstring(systemId), smppCstring(password), smppCstring(systemType),
    Buffer.from([0x34, 0, 0]), smppCstring(""),
  ]);
  return smppPdu(SMPP_COMMANDS.bindTransceiver, sequence, body);
}

function readCstring(buf: Buffer, off: number): { value: string; next: number } {
  const end = buf.indexOf(0, off);
  if (end < 0) throw new Error("SMPP cstring not terminated");
  return { value: buf.subarray(off, end).toString("utf8"), next: end + 1 };
}

/** Parse a deliver_sm PDU into the one inbound envelope (source_addr is the sender, short_message the text). */
export function parseDeliverSm(pdu: Buffer): InboundMessage & { sequence: number } {
  const head = smppParseHeader(pdu);
  if (head.commandId !== SMPP_COMMANDS.deliverSm) throw new Error("not a deliver_sm PDU");
  let off = 16;
  const service = readCstring(pdu, off); off = service.next;
  off += 2; // source_addr_ton, source_addr_npi
  const source = readCstring(pdu, off); off = source.next;
  off += 2; // dest_addr_ton, dest_addr_npi
  const dest = readCstring(pdu, off); off = dest.next;
  off += 3; // esm_class, protocol_id, priority_flag
  const sched = readCstring(pdu, off); off = sched.next;
  const validity = readCstring(pdu, off); off = validity.next;
  off += 4; // registered_delivery, replace_if_present, data_coding, sm_default_msg_id
  const smLength = pdu[off] ?? 0; off += 1;
  const text = pdu.subarray(off, off + smLength).toString("utf8");
  return {
    channel: "smpp",
    provider_message_id: `smpp:${source.value}:${head.sequence}:${createHash("sha256").update(text).digest("hex").slice(0, 16)}`,
    from: source.value, text: text.slice(0, 480), ...inboundCommand(text), sequence: head.sequence,
  };
}
