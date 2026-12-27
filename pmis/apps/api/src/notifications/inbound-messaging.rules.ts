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
  /** Destination the provider delivered to (WhatsApp phone_number_id), when the payload names it. */
  to?: string | null;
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
      const metadata = (value.metadata ?? {}) as Record<string, unknown>;
      const to = typeof metadata.phone_number_id === "string" ? metadata.phone_number_id : null;
      for (const msg of (Array.isArray(value.messages) ? value.messages : []) as Record<string, unknown>[]) {
        const id = String(msg.id ?? ""); const from = String(msg.from ?? "");
        if (!id || !from) continue;
        const type = typeof msg.type === "string" ? msg.type : "text";
        // Native completeness: a button/interactive reply carries its title
        // as text and may drive a command; any other media type is recorded
        // as a reply naming its type, never silently dropped, never a command.
        const interactive = msg.interactive as Record<string, unknown> | undefined;
        const buttonReply = interactive?.button_reply as Record<string, unknown> | undefined;
        const listReply = interactive?.list_reply as Record<string, unknown> | undefined;
        const button = msg.button as Record<string, unknown> | undefined;
        const titled = String(buttonReply?.title ?? listReply?.title ?? button?.text ?? "");
        const text = type === "text"
          ? String((msg.text as Record<string, unknown> | undefined)?.body ?? "")
          : titled || `[${type}]`;
        const cmd = type === "text" || titled ? inboundCommand(text) : { command: "reply" as const, ref: null };
        messages.push({
          channel: "whatsapp", provider_message_id: id,
          from, text: text.slice(0, 1000), ...cmd, to,
        });
      }
      for (const st of (Array.isArray(value.statuses) ? value.statuses : []) as Record<string, unknown>[]) {
        const sid = String(st.id ?? ""); const status = String(st.status ?? "");
        if (!sid || !status) continue;
        statuses.push({
          provider_message_id: sid, status,
          recipient: String(st.recipient_id ?? ""),
        });
      }
    }
  }
  return { messages, statuses };
}

/** Constant-time secret comparison (Telegram header, SMS gateway secret, WhatsApp verify token). */
export function secretEqual(expected: string, given: string): boolean {
  return Boolean(expected) && safeEqualHex(expected, given);
}
export const telegramSecretOk = secretEqual;

export function parseTelegramUpdate(update: Record<string, unknown>): InboundMessage | null {
  // Edited messages never drive a command: an edit must not turn an old
  // message into an APPROVE. Group/channel chats are refused too: the
  // mapped sender is the sending user, never a chat any member can speak in.
  const msg = update.message as Record<string, unknown> | undefined;
  if (!msg) return null;
  const chat = (msg.chat ?? {}) as Record<string, unknown>;
  if (chat.type !== undefined && chat.type !== "private") return null;
  const sender = (msg.from ?? {}) as Record<string, unknown>;
  if (sender.is_bot === true || sender.id === undefined || sender.id === null) return null;
  const text = String(msg.text ?? "");
  return {
    channel: "telegram",
    provider_message_id: `tg:${String(update.update_id ?? "")}:${String(msg.message_id ?? "")}`,
    from: String(sender.id), text: text.slice(0, 1000), ...inboundCommand(text),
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
export function smppPdu(commandId: number, sequence: number, body: Buffer, status = 0): Buffer {
  const head = Buffer.alloc(16);
  head.writeUInt32BE(16 + body.length, 0);
  head.writeUInt32BE(commandId >>> 0, 4);
  head.writeUInt32BE(status >>> 0, 8);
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
  /** Field mapping: register-record data fields (custom fields included) whose value may carry the ticket/permit reference. */
  ref_fields: string[];
  sender_map: SenderMapping[];
  last_test: { fingerprint: string; ok: boolean; at: string } | null;
}

export const INBOUND_DEFAULT_REF_FIELDS = ["ref", "code", "number", "ticket_ref", "permit_ref"] as const;

export const INBOUND_DEFAULT_CONFIG: InboundConfig = {
  enabled: false, smpp_host: null, smpp_port: 2775, smpp_system_id: null,
  whatsapp_phone_number_id: null, allow_inbound_decisions: false,
  ref_fields: [...INBOUND_DEFAULT_REF_FIELDS], sender_map: [], last_test: null,
};

/** A successful Test Connection stays fresh for 24 hours (the framework gate). */
export const INBOUND_TEST_MAX_AGE_MS = 24 * 3_600_000;
export function inboundTestFresh(
  lastTest: InboundConfig["last_test"], nowMs: number = Date.now(),
): boolean {
  if (!lastTest?.ok || !lastTest.at) return false;
  const at = Date.parse(lastTest.at);
  return !Number.isNaN(at) && nowMs - at <= INBOUND_TEST_MAX_AGE_MS && at <= nowMs;
}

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
    ref_fields: Array.isArray(r.ref_fields)
      ? [...new Set(r.ref_fields.filter((f): f is string =>
          typeof f === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(f)))].slice(0, 20)
      : [...INBOUND_DEFAULT_REF_FIELDS],
    sender_map: map.filter((m): m is SenderMapping => {
      const x = m as Record<string, unknown>;
      return typeof x?.channel === "string" && typeof x?.from === "string" && typeof x?.user_id === "string";
    }).slice(0, 200).map((m) => ({
      channel: m.channel.trim().toLowerCase(), from: m.from.trim(), user_id: m.user_id.trim().toLowerCase(),
    })),
    last_test: (r.last_test && typeof r.last_test === "object")
      ? (r.last_test as InboundConfig["last_test"]) : null,
  };
}

/**
 * Test fingerprint: binds a successful Test Connection to the exact config
 * and sealed-secret set it proved. Enabling requires last_test.fingerprint
 * to equal this value; any config/secret change invalidates the test.
 * Secret values never enter the fingerprint: the caller passes a SHA-256
 * digest of each sealed envelope, so rotating a secret to a different value
 * (not only adding/removing one) invalidates a previous Test Connection.
 */
export function inboundFingerprint(
  config: Partial<InboundConfig>, secretDigests: Record<string, string | boolean>,
): string {
  const c = inboundConfig(config as Record<string, unknown>);
  const { last_test: _ignored, enabled: _enabled, ...bound } = c;
  const presence = INBOUND_SECRET_NAMES
    .map((n) => `${n}:${typeof secretDigests[n] === "string" ? secretDigests[n] : secretDigests[n] ? 1 : 0}`)
    .join(",");
  return createHash("sha256").update(JSON.stringify(bound) + "|" + presence).digest("hex");
}

const SENDER_CHANNELS = ["whatsapp", "telegram", "sms", "smpp"] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Sender-map validation: known channel, strict user uuid, no conflicting duplicate sender. */
export function senderMapError(map: SenderMapping[]): string | null {
  if (map.length > 200) return "sender_map holds at most 200 mappings.";
  const seen = new Map<string, string>();
  for (const m of map) {
    if (!(SENDER_CHANNELS as readonly string[]).includes(m.channel)) {
      return `sender_map channel must be one of ${SENDER_CHANNELS.join(", ")}.`;
    }
    if (!m.from || m.from.length > 64) return "sender_map from is required (at most 64 characters).";
    if (!UUID_RE.test(m.user_id)) return "sender_map user_id must be a user uuid.";
    const key = `${m.channel}:${m.from}`;
    const prior = seen.get(key);
    if (prior !== undefined && prior !== m.user_id) {
      return `sender_map conflict: ${m.channel} sender ${m.from} is mapped to two different users.`;
    }
    if (prior !== undefined) return `sender_map duplicate: ${m.channel} sender ${m.from} is mapped twice.`;
    seen.set(key, m.user_id);
  }
  return null;
}

/** Config validation for the Settings save door: refuse, never silently coerce. */
export function inboundConfigError(raw: Record<string, unknown>, config: InboundConfig): string | null {
  if (raw.smpp_port !== undefined
    && (!Number.isInteger(raw.smpp_port) || Number(raw.smpp_port) < 1 || Number(raw.smpp_port) > 65535)) {
    return "smpp_port must be an integer between 1 and 65535.";
  }
  if (config.smpp_host && (/[\s/:@]/.test(config.smpp_host) || config.smpp_host.length > 253)) {
    return "smpp_host must be a host name or address without scheme, port or spaces.";
  }
  if (config.smpp_system_id && (config.smpp_system_id.length > 16 || config.smpp_system_id.includes("\0"))) {
    return "smpp_system_id is at most 16 characters.";
  }
  if (config.whatsapp_phone_number_id && !/^\d{5,20}$/.test(config.whatsapp_phone_number_id)) {
    return "whatsapp_phone_number_id must be digits only.";
  }
  if (raw.ref_fields !== undefined) {
    const fields = raw.ref_fields;
    if (!Array.isArray(fields) || fields.length < 1 || fields.length > 20
      || fields.some((f) => typeof f !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(f))) {
      return "ref_fields must list 1 to 20 register data field names (lowercase identifiers, custom fields included).";
    }
  }
  return senderMapError(config.sender_map);
}

export function smppCstring(value: string): Buffer {
  const clean = String(value);
  if (clean.includes("\0") || Buffer.byteLength(clean, "utf8") > 64) {
    throw new Error("SMPP cstring value refused (NUL byte or over 64 bytes); never truncated silently");
  }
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
  if (head.length !== pdu.length || head.length < 16) throw new Error("SMPP PDU length mismatch");
  let off = 16;
  const need = (n: number) => { if (off + n > pdu.length) throw new Error("SMPP deliver_sm truncated"); };
  const service = readCstring(pdu, off); off = service.next;
  need(2); off += 2; // source_addr_ton, source_addr_npi
  const source = readCstring(pdu, off); off = source.next;
  need(2); off += 2; // dest_addr_ton, dest_addr_npi
  const dest = readCstring(pdu, off); off = dest.next;
  need(3); off += 3; // esm_class, protocol_id, priority_flag
  const sched = readCstring(pdu, off); off = sched.next;
  const validity = readCstring(pdu, off); off = validity.next;
  need(5); off += 2; // registered_delivery, replace_if_present
  const dataCoding = pdu[off] ?? 0; off += 2; // data_coding, sm_default_msg_id
  const smLength = pdu[off] ?? 0; off += 1;
  need(smLength);
  const rawText = pdu.subarray(off, off + smLength); off += smLength;
  // data_coding 8 = UCS2 (UTF-16BE), 3 = Latin-1; 0/default and others are
  // read as UTF-8/ASCII, which covers the command grammar. A command in an
  // undecodable coding simply parses as a reply, never as a decision.
  let text: string;
  if (dataCoding === 8) {
    const swapped = Buffer.alloc(rawText.length - (rawText.length % 2));
    for (let i = 0; i + 1 < rawText.length; i += 2) { swapped[i] = rawText[i + 1]!; swapped[i + 1] = rawText[i]!; }
    text = swapped.toString("utf16le");
  } else if (dataCoding === 3) {
    text = rawText.toString("latin1");
  } else {
    text = rawText.toString("utf8");
  }
  // Optional TLVs: receipted_message_id (0x001e) is the SMSC's stable id for
  // a delivery receipt; prefer it over the per-bind sequence for dedupe.
  let receiptedId: string | null = null;
  while (off + 4 <= pdu.length) {
    const tag = pdu.readUInt16BE(off); const len = pdu.readUInt16BE(off + 2); off += 4;
    if (off + len > pdu.length) throw new Error("SMPP deliver_sm TLV truncated");
    if (tag === 0x001e) receiptedId = pdu.subarray(off, off + len).toString("utf8").replace(/\0+$/, "");
    off += len;
  }
  if (off !== pdu.length) throw new Error("SMPP deliver_sm trailing partial TLV");
  if (!source.value) throw new Error("SMPP deliver_sm has no source_addr");
  return {
    channel: "smpp",
    provider_message_id: receiptedId
      ? `smpp:receipt:${receiptedId}`
      : `smpp:${source.value}:${head.sequence}:${createHash("sha256").update(text).digest("hex").slice(0, 16)}`,
    from: source.value, text: text.slice(0, 480), ...inboundCommand(text), sequence: head.sequence,
    to: dest.value || null,
  };
}
