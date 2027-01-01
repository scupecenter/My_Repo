import { connect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { createHash, createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";
import { gunzipSync, inflateSync } from "node:zlib";

/**
 * Package 56 native Kafka wire protocol (no REST proxy, no SDK dependency):
 * ApiVersions, Metadata, Produce (record batch v2, CRC32C, murmur2
 * partitioner), consumer-group Join/Sync/Heartbeat/Leave, OffsetFetch/
 * OffsetCommit, ListOffsets and Fetch with record-batch decoding
 * (none/gzip/deflate). Transport is plain TCP only when no password is
 * sealed; a sealed SASL password (PLAIN or SCRAM-SHA-256) requires TLS
 * with certificate verification (optional screen CA), exactly like the
 * MQTT door. All connection data comes from Settings; zero env.
 */
export interface KafkaConfig {
  brokers: string[];
  tls: boolean;
  caPem?: string | null;
  saslMechanism?: string | null; // 'PLAIN' | 'SCRAM-SHA-256' | null
  username?: string | null;
  password?: string; // unsealed by the caller, never logged
  clientId?: string;
  acks?: number; // 1 | -1
  timeoutMs?: number;
}
export interface KafkaRecord { topic: string; partition: number; offset: number; key: string | null; value: string }

/* ---------------- CRC32C + murmur2 (Kafka partitioner) ---------------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();
export function crc32c(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const b of buf) crc = (CRC_TABLE[(crc ^ b) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export function kafkaMurmur2(data: Buffer): number {
  const m = 0x5bd1e995; const r = 24;
  let h = (0x9747b28c ^ data.length) | 0;
  const len4 = data.length >> 2;
  for (let i = 0; i < len4; i++) {
    let k = data.readInt32LE(i * 4);
    k = Math.imul(k, m); k ^= k >>> r; k = Math.imul(k, m);
    h = Math.imul(h, m); h ^= k;
  }
  const rem = data.length & 3; const base = len4 * 4;
  if (rem >= 3) h ^= (data[base + 2] as number) << 16;
  if (rem >= 2) h ^= (data[base + 1] as number) << 8;
  if (rem >= 1) { h ^= data[base] as number; h = Math.imul(h, m); }
  h ^= h >>> 13; h = Math.imul(h, m); h ^= h >>> 15;
  return h;
}
export function kafkaPartitionForKey(key: string, partitions: number): number {
  if (partitions < 1) throw new Error("kafka topic has no partitions");
  return (kafkaMurmur2(Buffer.from(key, "utf8")) & 0x7fffffff) % partitions;
}
export function parseKafkaBrokers(raw: unknown): { host: string; port: number }[] {
  const list = Array.isArray(raw) ? raw.map(String)
    : typeof raw === "string" ? raw.split(",") : [];
  const out: { host: string; port: number }[] = [];
  for (const entry of list) {
    const v = entry.trim().replace(/^(kafka|ssl|sasl_ssl|sasl_plaintext):\/\//, "");
    if (!v) continue;
    const at = v.lastIndexOf(":");
    const host = at > 0 ? v.slice(0, at) : v;
    const port = at > 0 ? Number(v.slice(at + 1)) : 9092;
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`kafka_brokers entry is invalid: ${entry}`);
    }
    out.push({ host, port });
  }
  return out;
}
export function kafkaTransportVerdict(cfg: KafkaConfig): { ok: boolean; detail: string } {
  if (!cfg.brokers.length) return { ok: false, detail: "kafka_brokers is not configured (host:port list from Settings)" };
  if (cfg.password && !cfg.tls) {
    return { ok: false, detail: "kafka_password is sealed but kafka_tls is off; enable TLS so SASL never travels plain TCP" };
  }
  const mech = (cfg.saslMechanism ?? "").toUpperCase();
  if (mech && mech !== "PLAIN" && mech !== "SCRAM-SHA-256") {
    return { ok: false, detail: `kafka_sasl_mechanism ${mech} is not supported (PLAIN or SCRAM-SHA-256)` };
  }
  if (mech && (!cfg.username || !cfg.password)) {
    return { ok: false, detail: "kafka_username and the sealed kafka_password are required for SASL" };
  }
  return { ok: true, detail: cfg.tls ? "Kafka native over TLS" : "Kafka native plain TCP (no password)" };
}

/* ---------------- wire writer/reader (non-flexible versions) ---------------- */
class Writer {
  private parts: Buffer[] = [];
  i8(v: number): this { const b = Buffer.alloc(1); b.writeInt8(v); this.parts.push(b); return this; }
  i16(v: number): this { const b = Buffer.alloc(2); b.writeInt16BE(v); this.parts.push(b); return this; }
  i32(v: number): this { const b = Buffer.alloc(4); b.writeInt32BE(v); this.parts.push(b); return this; }
  i64(v: number | bigint): this { const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt(v)); this.parts.push(b); return this; }
  raw(b: Buffer): this { this.parts.push(b); return this; }
  str(v: string | null): this {
    if (v === null) return this.i16(-1);
    const b = Buffer.from(v, "utf8"); return this.i16(b.length).raw(b);
  }
  bytes(v: Buffer | null): this {
    if (v === null) return this.i32(-1);
    return this.i32(v.length).raw(v);
  }
  bool(v: boolean): this { return this.i8(v ? 1 : 0); }
  varint(v: number): this { // zigzag
    let n = (v << 1) ^ (v >> 31);
    const out: number[] = [];
    do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n);
    this.parts.push(Buffer.from(out)); return this;
  }
  varlong(v: number): this {
    let n = BigInt(v); n = (n << 1n) ^ (n >> 63n);
    const out: number[] = [];
    do { let b = Number(n & 0x7fn); n >>= 7n; if (n) b |= 0x80; out.push(b); } while (n);
    this.parts.push(Buffer.from(out)); return this;
  }
  build(): Buffer { return Buffer.concat(this.parts); }
}
class Reader {
  private pos = 0;
  constructor(private readonly buf: Buffer) {}
  remaining(): number { return this.buf.length - this.pos; }
  i8(): number { const v = this.buf.readInt8(this.pos); this.pos += 1; return v; }
  i16(): number { const v = this.buf.readInt16BE(this.pos); this.pos += 2; return v; }
  i32(): number { const v = this.buf.readInt32BE(this.pos); this.pos += 4; return v; }
  i64(): number { const v = this.buf.readBigInt64BE(this.pos); this.pos += 8; return Number(v); }
  str(): string | null {
    const n = this.i16(); if (n < 0) return null;
    const v = this.buf.subarray(this.pos, this.pos + n).toString("utf8"); this.pos += n; return v;
  }
  bytes(): Buffer | null {
    const n = this.i32(); if (n < 0) return null;
    const v = Buffer.from(this.buf.subarray(this.pos, this.pos + n)); this.pos += n; return v;
  }
  bool(): boolean { return this.i8() !== 0; }
  take(n: number): string {
    const v = this.buf.subarray(this.pos, this.pos + n).toString("utf8");
    this.pos += n;
    return v;
  }
  varlong(): number {
    let n = 0n; let shift = 0n;
    for (;;) {
      const b = this.buf[this.pos++] as number;
      n |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) break;
      shift += 7n;
    }
    return Number((n >> 1n) ^ -(n & 1n));
  }
  varint(): number { return this.varlong(); }
}

/* ---------------- record batch v2 ---------------- */
export function encodeRecordBatch(key: string | null, value: string, timestampMs = Date.now()): Buffer {
  const keyBuf = key === null ? null : Buffer.from(key, "utf8");
  const valueBuf = Buffer.from(value, "utf8");
  const recordBody = new Writer().i8(0).varlong(0).varint(0)
    .varint(keyBuf === null ? -1 : keyBuf.length).raw(keyBuf ?? Buffer.alloc(0))
    .varint(valueBuf.length).raw(valueBuf).varint(0).build();
  const record = Buffer.concat([new Writer().varint(recordBody.length).build(), recordBody]);
  const tail = new Writer().i16(0) // attributes: no compression, create time
    .i32(0) // last offset delta
    .i64(timestampMs).i64(timestampMs)
    .i64(-1).i16(-1).i32(-1) // producer id/epoch/sequence: non-transactional
    .i32(1).raw(record).build();
  const head = new Writer().i64(0) // base offset (broker assigns)
    .i32(4 + 1 + 4 + tail.length) // batch length after this field
    .i32(-1).i8(2).build();
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32c(tail));
  return Buffer.concat([head, crc, tail]);
}
export function decodeRecordBatches(buf: Buffer, topic: string, partition: number): KafkaRecord[] {
  const out: KafkaRecord[] = [];
  let pos = 0;
  while (pos + 61 <= buf.length) {
    const baseOffset = Number(buf.readBigInt64BE(pos));
    const batchLength = buf.readInt32BE(pos + 8);
    if (batchLength < 49 || pos + 12 + batchLength > buf.length) break;
    const magic = buf.readInt8(pos + 16);
    if (magic !== 2) throw new Error(`kafka record magic ${magic} is not supported (v2 required)`);
    const attributes = buf.readInt16BE(pos + 21);
    const codec = attributes & 0x07;
    const count = buf.readInt32BE(pos + 57);
    let records = buf.subarray(pos + 61, pos + 12 + batchLength);
    if (codec === 1) records = gunzipSync(records);
    else if (codec === 2) records = inflateSync(records);
    else if (codec !== 0) throw new Error(`kafka compression codec ${codec} is not supported (none/gzip/deflate)`);
    const r = new Reader(Buffer.from(records));
    for (let i = 0; i < count && r.remaining() > 0; i++) {
      const len = r.varint();
      const start = records.length - r.remaining();
      r.i8(); r.varlong();
      const offsetDelta = r.varint();
      const keyLen = r.varint();
      const key = keyLen < 0 ? null : r.take(keyLen);
      const valueLen = r.varint();
      const value = valueLen < 0 ? "" : r.take(valueLen);
      const headers = r.varint();
      for (let h = 0; h < headers; h++) {
        const hk = r.varint(); if (hk > 0) r.take(hk);
        const hv = r.varint(); if (hv > 0) r.take(hv);
      }
      void start; void len;
      out.push({ topic, partition, offset: baseOffset + offsetDelta, key, value });
    }
    pos += 12 + batchLength;
  }
  return out;
}
/* ---------------- connection ---------------- */
const API = {
  produce: 0, fetch: 1, listOffsets: 2, metadata: 3, offsetCommit: 8,
  offsetFetch: 9, findCoordinator: 10, joinGroup: 11, heartbeat: 12,
  leaveGroup: 13, syncGroup: 14, saslHandshake: 17, apiVersions: 18,
  saslAuthenticate: 36,
} as const;
const ERRORS: Record<number, string> = {
  1: "OFFSET_OUT_OF_RANGE", 3: "UNKNOWN_TOPIC_OR_PARTITION", 5: "LEADER_NOT_AVAILABLE",
  6: "NOT_LEADER_OR_FOLLOWER", 7: "REQUEST_TIMED_OUT", 10: "MESSAGE_TOO_LARGE",
  14: "COORDINATOR_LOAD_IN_PROGRESS", 15: "COORDINATOR_NOT_AVAILABLE",
  16: "NOT_COORDINATOR", 22: "ILLEGAL_GENERATION", 25: "UNKNOWN_MEMBER_ID",
  27: "REBALANCE_IN_PROGRESS", 29: "TOPIC_AUTHORIZATION_FAILED",
  30: "GROUP_AUTHORIZATION_FAILED", 31: "CLUSTER_AUTHORIZATION_FAILED",
  37: "INVALID_REQUEST", 58: "SASL_AUTHENTICATION_FAILED",
};
export function kafkaError(code: number, where: string): Error {
  return new Error(`kafka ${where} failed: ${ERRORS[code] ?? `error ${code}`}`);
}

class KafkaConnection {
  private sock: Socket | undefined;
  private buf = Buffer.alloc(0);
  private correlation = 0;
  private pending = new Map<number, { resolve: (r: Reader) => void; reject: (e: Error) => void }>();
  constructor(private readonly cfg: KafkaConfig, private readonly host: string, private readonly port: number) {}

  async open(): Promise<void> {
    const timeout = this.cfg.timeoutMs ?? 15000;
    await new Promise<void>((resolve, reject) => {
      const sock = this.cfg.tls
        ? tlsConnect({
            host: this.host, port: this.port, servername: this.host,
            ca: this.cfg.caPem?.trim() ? this.cfg.caPem : undefined,
            rejectUnauthorized: true, minVersion: "TLSv1.2",
          })
        : connect(this.port, this.host);
      this.sock = sock;
      sock.setTimeout(timeout, () => sock.destroy(new Error(`kafka broker ${this.host}:${this.port} timed out`)));
      sock.once(this.cfg.tls ? "secureConnect" : "connect", () => resolve());
      sock.once("error", (e) => reject(new Error(`kafka broker ${this.host}:${this.port} unreachable: ${e.message}`)));
      sock.on("data", (d: Buffer) => this.onData(d));
      sock.on("close", () => {
        for (const p of this.pending.values()) p.reject(new Error("kafka connection closed"));
        this.pending.clear();
      });
    });
    await this.authenticate();
  }
  close(): void { this.sock?.destroy(); this.sock = undefined; }
  private onData(d: Buffer): void {
    this.buf = Buffer.concat([this.buf, d]);
    for (;;) {
      if (this.buf.length < 4) return;
      const size = this.buf.readInt32BE(0);
      if (size < 4 || size > 64 * 1024 * 1024) { this.close(); return; }
      if (this.buf.length < 4 + size) return;
      const frame = this.buf.subarray(4, 4 + size);
      this.buf = this.buf.subarray(4 + size);
      const correlation = frame.readInt32BE(0);
      const p = this.pending.get(correlation);
      if (p) { this.pending.delete(correlation); p.resolve(new Reader(Buffer.from(frame.subarray(4)))); }
    }
  }
  request(apiKey: number, apiVersion: number, body: Buffer, timeoutMs?: number): Promise<Reader> {
    const correlation = ++this.correlation;
    const head = new Writer().i16(apiKey).i16(apiVersion).i32(correlation)
      .str(this.cfg.clientId ?? "om-bridge").build();
    const frame = Buffer.concat([head, body]);
    const size = Buffer.alloc(4); size.writeInt32BE(frame.length);
    return new Promise<Reader>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(correlation);
        reject(new Error(`kafka request ${apiKey} timed out`));
      }, timeoutMs ?? this.cfg.timeoutMs ?? 15000);
      this.pending.set(correlation, {
        resolve: (r) => { clearTimeout(timer); resolve(r); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.sock?.write(Buffer.concat([size, frame]));
    });
  }
  private async authenticate(): Promise<void> {
    const mech = (this.cfg.saslMechanism ?? "").toUpperCase();
    if (!mech) return;
    const hs = await this.request(API.saslHandshake, 1, new Writer().str(mech).build());
    const hsError = hs.i16();
    const mechanisms: string[] = [];
    const n = hs.i32();
    for (let i = 0; i < n; i++) mechanisms.push(hs.str() ?? "");
    if (hsError !== 0 || !mechanisms.includes(mech)) throw kafkaError(hsError || 58, "sasl handshake");
    const send = async (payload: Buffer): Promise<Buffer> => {
      const r = await this.request(API.saslAuthenticate, 1, new Writer().bytes(payload).build());
      const error = r.i16();
      const message = r.str();
      const authBytes = r.bytes() ?? Buffer.alloc(0);
      if (error !== 0) throw new Error(`kafka SASL ${mech} refused: ${message ?? ERRORS[error] ?? error}`);
      return authBytes;
    };
    const username = this.cfg.username ?? "";
    const password = this.cfg.password ?? "";
    if (mech === "PLAIN") {
      await send(Buffer.concat([Buffer.from([0]), Buffer.from(username), Buffer.from([0]), Buffer.from(password)]));
      return;
    }
    // SCRAM-SHA-256 (RFC 5802/7677)
    const esc = (v: string) => v.replace(/=/g, "=3D").replace(/,/g, "=2C");
    const clientNonce = randomBytes(18).toString("base64");
    const clientFirstBare = `n=${esc(username)},r=${clientNonce}`;
    const serverFirst = (await send(Buffer.from(`n,,${clientFirstBare}`, "utf8"))).toString("utf8");
    const attrs = Object.fromEntries(serverFirst.split(",").map((p) => [p.slice(0, 1), p.slice(2)]));
    const serverNonce = attrs.r ?? "";
    if (!serverNonce.startsWith(clientNonce) || !attrs.s || !attrs.i) {
      throw new Error("kafka SCRAM server-first message is invalid");
    }
    const salted = pbkdf2Sync(password, Buffer.from(attrs.s, "base64"), Number(attrs.i), 32, "sha256");
    const clientKey = createHmac("sha256", salted).update("Client Key").digest();
    const storedKey = createHash("sha256").update(clientKey).digest();
    const clientFinalNoProof = `c=biws,r=${serverNonce}`;
    const authMessage = `${clientFirstBare},${serverFirst},${clientFinalNoProof}`;
    const signature = createHmac("sha256", storedKey).update(authMessage).digest();
    const proof = Buffer.from(clientKey.map((b, i) => b ^ (signature[i] as number)));
    const serverFinal = (await send(Buffer.from(`${clientFinalNoProof},p=${proof.toString("base64")}`, "utf8"))).toString("utf8");
    const serverKey = createHmac("sha256", salted).update("Server Key").digest();
    const expected = createHmac("sha256", serverKey).update(authMessage).digest("base64");
    const given = serverFinal.split(",").find((p) => p.startsWith("v="))?.slice(2) ?? "";
    const a = Buffer.from(given); const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new Error("kafka SCRAM server signature verification failed");
    }
  }
}

/* ---------------- client ---------------- */
interface TopicMeta { partitions: { index: number; leader: number; error: number }[] }
export class KafkaNativeClient {
  private brokers = new Map<number, { host: string; port: number }>();
  constructor(private readonly cfg: KafkaConfig) {
    const verdict = kafkaTransportVerdict(cfg);
    if (!verdict.ok) throw new Error(verdict.detail);
  }
  private async connectAny(): Promise<KafkaConnection> {
    let last: Error | undefined;
    for (const b of parseKafkaBrokers(this.cfg.brokers)) {
      const conn = new KafkaConnection(this.cfg, b.host, b.port);
      try { await conn.open(); return conn; } catch (e) { last = e as Error; conn.close(); }
    }
    throw last ?? new Error("no kafka broker reachable");
  }
  private async connectNode(nodeId: number): Promise<KafkaConnection> {
    const b = this.brokers.get(nodeId);
    if (!b) return this.connectAny();
    const conn = new KafkaConnection(this.cfg, b.host, b.port);
    await conn.open();
    return conn;
  }
  async metadata(topic: string): Promise<TopicMeta> {
    const conn = await this.connectAny();
    try {
      const body = new Writer().i32(1).str(topic).bool(false).bool(false).bool(false).build();
      const r = await conn.request(API.metadata, 8, body);
      r.i32(); // throttle
      const brokerCount = r.i32();
      this.brokers.clear();
      for (let i = 0; i < brokerCount; i++) {
        const nodeId = r.i32(); const host = r.str() ?? ""; const port = r.i32(); r.str();
        this.brokers.set(nodeId, { host, port });
      }
      r.str(); r.i32(); // cluster id, controller
      const topicCount = r.i32();
      for (let i = 0; i < topicCount; i++) {
        const error = r.i16(); const name = r.str(); r.bool();
        const parts: TopicMeta["partitions"] = [];
        const pc = r.i32();
        for (let j = 0; j < pc; j++) {
          const pError = r.i16(); const index = r.i32(); const leader = r.i32(); r.i32();
          const replicas = r.i32(); for (let k = 0; k < replicas; k++) r.i32();
          const isr = r.i32(); for (let k = 0; k < isr; k++) r.i32();
          const offline = r.i32(); for (let k = 0; k < offline; k++) r.i32();
          parts.push({ index, leader, error: pError });
        }
        if (name === topic) {
          if (error !== 0) throw kafkaError(error, `metadata ${topic}`);
          if (!parts.length || parts.some((p) => p.leader < 0)) {
            throw new Error(`kafka topic ${topic} has no partition leader yet`);
          }
          return { partitions: parts.sort((a, b) => a.index - b.index) };
        }
      }
      throw new Error(`kafka topic ${topic} not found in metadata`);
    } finally { conn.close(); }
  }
  async probe(topic: string): Promise<string> {
    const meta = await this.metadata(topic);
    return `Kafka native metadata ok: topic ${topic}, ${meta.partitions.length} partition(s), leader(s) ${meta.partitions.map((p) => p.leader).join(",")}`;
  }
  async produce(topic: string, key: string | null, value: string): Promise<{ partition: number; offset: number }> {
    const meta = await this.metadata(topic);
    const partition = key === null ? 0 : kafkaPartitionForKey(key, meta.partitions.length);
    const leader = (meta.partitions.find((p) => p.index === partition) ?? meta.partitions[0] as TopicMeta["partitions"][number]).leader;
    const conn = await this.connectNode(leader);
    try {
      const batch = encodeRecordBatch(key, value);
      const body = new Writer().str(null).i16(this.cfg.acks === -1 ? -1 : 1).i32(30000)
        .i32(1).str(topic).i32(1).i32(partition).bytes(batch).build();
      const r = await conn.request(API.produce, 8, body, 35000);
      const topicCount = r.i32();
      for (let i = 0; i < topicCount; i++) {
        r.str();
        const pc = r.i32();
        for (let j = 0; j < pc; j++) {
          const index = r.i32(); const error = r.i16();
          const baseOffset = r.i64(); r.i64(); r.i64();
          const recordErrors = r.i32();
          for (let k = 0; k < recordErrors; k++) { r.i32(); r.str(); }
          r.str();
          if (index === partition) {
            if (error !== 0) throw kafkaError(error, `produce ${topic}`);
            return { partition, offset: baseOffset };
          }
        }
      }
      throw new Error(`kafka produce ${topic}: partition missing in response`);
    } finally { conn.close(); }
  }
  /** One consumer-group poll: join, sync (range assignment), fetch every
   * assigned partition from its committed offset (or ListOffsets per
   * autoOffsetReset), hand records to the caller, commit, leave. */
  async consumeOnce(
    topic: string, groupId: string, autoOffsetReset: "latest" | "earliest",
    handle: (rec: KafkaRecord) => Promise<void>,
  ): Promise<number> {
    const meta = await this.metadata(topic);
    const boot = await this.connectAny();
    let coordinator: KafkaConnection;
    try {
      const r = await boot.request(API.findCoordinator, 2, new Writer().str(groupId).i8(0).build());
      r.i32();
      const error = r.i16(); r.str();
      const nodeId = r.i32(); const host = r.str() ?? ""; const port = r.i32();
      if (error !== 0) throw kafkaError(error, "find coordinator");
      if (host && port) this.brokers.set(nodeId, { host, port });
      coordinator = await this.connectNode(nodeId);
    } finally { boot.close(); }
    let memberId = "";
    let generation: number;
    try {
      const subscription = new Writer().i16(0).i32(1).str(topic).bytes(null).build();
      const joinBody = () => new Writer().str(groupId).i32(30000).i32(60000)
        .str(memberId).str(null).str("consumer")
        .i32(1).str("range").bytes(subscription).build();
      let join = await coordinator.request(API.joinGroup, 5, joinBody(), 70000);
      join.i32(); // throttle
      let joinError = join.i16();
      if (joinError === 79) { // MEMBER_ID_REQUIRED: broker issued an id, rejoin with it
        join.i32(); join.str(); join.str(); memberId = join.str() ?? "";
        join = await coordinator.request(API.joinGroup, 5, joinBody(), 70000);
        join.i32();
        joinError = join.i16();
      }
      if (joinError !== 0) throw kafkaError(joinError, "join group");
      generation = join.i32();
      join.str(); // protocol name
      const leaderId = join.str() ?? "";
      memberId = join.str() ?? memberId;
      const members: { id: string; topics: string[] }[] = [];
      const memberCount = join.i32();
      for (let i = 0; i < memberCount; i++) {
        const id = join.str() ?? ""; join.str(); // group instance id
        const md = join.bytes();
        const topics: string[] = [];
        if (md && md.length > 6) {
          const mr = new Reader(md); mr.i16();
          const tc = mr.i32();
          for (let t = 0; t < tc; t++) topics.push(mr.str() ?? "");
        }
        members.push({ id, topics });
      }
      // Range assignment by the leader; followers send an empty assignment.
      const assignments: { id: string; bytes: Buffer }[] = [];
      if (leaderId === memberId) {
        const eligible = members.filter((m) => m.topics.includes(topic));
        const per = Math.ceil(meta.partitions.length / Math.max(1, eligible.length));
        eligible.forEach((m, idx) => {
          const mine = meta.partitions.slice(idx * per, (idx + 1) * per).map((p) => p.index);
          const w = new Writer().i16(0).i32(1).str(topic).i32(mine.length);
          for (const p of mine) w.i32(p);
          assignments.push({ id: m.id, bytes: w.bytes(null).build() });
        });
      }
      const syncWriter = new Writer().str(groupId).i32(generation).str(memberId).str(null)
        .i32(assignments.length);
      for (const a of assignments) syncWriter.str(a.id).bytes(a.bytes);
      const sync = await coordinator.request(API.syncGroup, 3, syncWriter.build(), 70000);
      sync.i32();
      const syncError = sync.i16();
      if (syncError !== 0) throw kafkaError(syncError, "sync group");
      const assignment = sync.bytes();
      const assigned: number[] = [];
      if (assignment && assignment.length > 6) {
        const ar = new Reader(assignment); ar.i16();
        const tc = ar.i32();
        for (let t = 0; t < tc; t++) {
          const name = ar.str(); const pc = ar.i32();
          for (let p = 0; p < pc; p++) { const idx = ar.i32(); if (name === topic) assigned.push(idx); }
        }
      }
      if (!assigned.length) return 0;
      // Committed offsets, then ListOffsets for partitions without one.
      const committed = new Map<number, number>();
      const ofWriter = new Writer().str(groupId).i32(1).str(topic).i32(assigned.length);
      for (const p of assigned) ofWriter.i32(p);
      const of = await coordinator.request(API.offsetFetch, 5, ofWriter.build());
      of.i32();
      const ofTopics = of.i32();
      for (let i = 0; i < ofTopics; i++) {
        of.str();
        const pc = of.i32();
        for (let j = 0; j < pc; j++) {
          const partition = of.i32(); const offset = of.i64(); of.i32(); of.str();
          const error = of.i16();
          if (error === 0 && offset >= 0) committed.set(partition, offset);
        }
      }
      let handled = 0;
      const toCommit = new Map<number, number>();
      for (const partition of assigned) {
        const leader = (meta.partitions.find((p) => p.index === partition) as TopicMeta["partitions"][number]).leader;
        const conn = await this.connectNode(leader);
        try {
          let offset = committed.get(partition);
          if (offset === undefined) {
            const lo = await conn.request(API.listOffsets, 5, new Writer().i32(-1).i8(0)
              .i32(1).str(topic).i32(1).i32(partition)
              .i64(autoOffsetReset === "earliest" ? -2 : -1).build());
            lo.i32(); lo.i32(); lo.str(); lo.i32();
            const pIdx = lo.i32(); const error = lo.i16(); lo.i64();
            offset = lo.i64();
            if (error !== 0 || pIdx !== partition) throw kafkaError(error, "list offsets");
          }
          for (;;) {
            const fetch = await conn.request(API.fetch, 11, new Writer()
              .i32(-1).i32(1000).i32(1).i32(1048576).i8(0).i32(0).i32(-1)
              .i32(1).str(topic).i32(1).i32(partition).i32(-1).i64(offset).i32(-1).i64(-1)
              .i32(1048576).i32(0).str("").build(), 20000);
            fetch.i32(); fetch.i16(); fetch.i32();
            const ft = fetch.i32();
            let records: KafkaRecord[] = [];
            let highWatermark = offset;
            for (let i = 0; i < ft; i++) {
              fetch.str();
              const pc = fetch.i32();
              for (let j = 0; j < pc; j++) {
                const pIdx = fetch.i32(); const error = fetch.i16();
                highWatermark = fetch.i64(); fetch.i64(); fetch.i64();
                const aborted = fetch.i32();
                if (aborted > 0) for (let a = 0; a < aborted; a++) { fetch.i64(); fetch.i64(); }
                fetch.i32();
                const raw = fetch.bytes();
                if (error !== 0) throw kafkaError(error, `fetch ${topic}`);
                if (pIdx === partition && raw?.length) records = decodeRecordBatches(raw, topic, partition);
              }
            }
            if (!records.length) break;
            for (const rec of records) {
              if (rec.offset < offset) continue;
              await handle(rec);
              handled += 1;
              offset = rec.offset + 1;
            }
            toCommit.set(partition, offset);
            if (offset >= highWatermark) break;
          }
          if (!toCommit.has(partition)) toCommit.set(partition, offset);
        } finally { conn.close(); }
      }
      if (toCommit.size) {
        const w = new Writer().str(groupId).i32(generation).str(memberId).str(null)
          .i64(-1).i32(1).str(topic).i32(toCommit.size);
        for (const [partition, offset] of toCommit) {
          w.i32(partition).i64(offset).i32(-1).str(null);
        }
        const oc = await coordinator.request(API.offsetCommit, 7, w.build());
        oc.i32();
        const ocTopics = oc.i32();
        for (let i = 0; i < ocTopics; i++) {
          oc.str();
          const pc = oc.i32();
          for (let j = 0; j < pc; j++) {
            oc.i32(); const error = oc.i16();
            if (error !== 0) throw kafkaError(error, "offset commit");
          }
        }
      }
      return handled;
    } finally {
      if (memberId) {
        await coordinator.request(API.leaveGroup, 2,
          new Writer().str(groupId).str(memberId).build(), 5000).catch((err: unknown) => { console.warn('[p1] swallowed error in kafka-native.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      }
      coordinator.close();
    }
  }
}
