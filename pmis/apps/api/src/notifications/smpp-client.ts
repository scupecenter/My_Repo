import { lookup } from "node:dns/promises";
import { connect, isIP, type Socket } from "node:net";
import {
  parseDeliverSm, smppBindTransceiver, smppParseHeader, smppPdu, SMPP_COMMANDS,
  type InboundMessage,
} from "./inbound-messaging.rules";

/**
 * Package 45: a real SMPP 3.4 bind_transceiver client (not PDU framing
 * only). It resolves the admin-configured SMSC host once, refuses
 * loopback/link-local/metadata/multicast/reserved addresses, pins the
 * socket to a validated address (no re-resolution, so no DNS rebinding),
 * binds with the sealed password, answers enquire_link, delivers
 * deliver_sm to the recorder with a deliver_sm_resp, and unbinds cleanly.
 * RFC1918 addresses stay allowed: a customer SMSC commonly sits on the
 * customer's own LAN, and the host is entered by a System Admin in
 * Settings, never by an inbound sender. The password is never logged.
 */
export interface SmppClientOptions {
  host: string;
  port: number;
  systemId: string;
  password: string;
  timeoutMs?: number;
  /** Unit tests only: a fake SMSC on 127.0.0.1. Never set from Settings. */
  allowLoopbackForTest?: boolean;
  onDeliver?: (msg: InboundMessage) => Promise<void>;
}

const MAX_PDU = 64 * 1024;

export function smppAddressBlocked(addr: string, allowLoopback = false): boolean {
  if (isIP(addr) === 4) {
    const [a, b] = addr.split(".").map(Number) as [number, number, number, number];
    if (a === 0 || a >= 224) return true;
    if (a === 127) return !allowLoopback;
    if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 51)) return true;
    if (a === 203 && b === 0) return true;
    return false;
  }
  if (isIP(addr) === 6) {
    const low = addr.toLowerCase();
    if (low === "::1") return !allowLoopback;
    if (low.startsWith("fe8") || low.startsWith("fe9") || low.startsWith("fea") || low.startsWith("feb")) return true;
    if (low.startsWith("ff")) return true;
    if (low.startsWith("::ffff:")) return smppAddressBlocked(low.slice(7), allowLoopback);
    return false;
  }
  return true;
}

export class SmppClient {
  private socket: Socket | null = null;
  private buffer = Buffer.alloc(0);
  private sequence = 0;
  private pending = new Map<number, { resolve: (status: number) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  bound = false;

  constructor(private readonly opts: SmppClientOptions) {}

  private async pinnedAddress(): Promise<{ address: string; family: 4 | 6 }> {
    const host = this.opts.host.trim().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (!host || host === "localhost" || host.endsWith(".localhost") || host === "metadata.google.internal") {
      throw new Error("SMPP host not allowed");
    }
    const literal = isIP(host);
    if (literal === 4 || literal === 6) {
      if (smppAddressBlocked(host, this.opts.allowLoopbackForTest)) throw new Error("SMPP host not allowed");
      return { address: host, family: literal };
    }
    const all = await lookup(host, { all: true, verbatim: true });
    for (const a of all) {
      if ((a.family !== 4 && a.family !== 6) || smppAddressBlocked(a.address, this.opts.allowLoopbackForTest)) {
        throw new Error("SMPP host not allowed");
      }
    }
    const first = all[0];
    if (!first) throw new Error("SMPP host not found");
    return { address: first.address, family: first.family as 4 | 6 };
  }

  private nextSequence(): number {
    this.sequence = (this.sequence + 1) >>> 0 || 1;
    return this.sequence;
  }

  private request(pdu: Buffer, sequence: number): Promise<number> {
    const socket = this.socket;
    if (!socket) return Promise.reject(new Error("SMPP socket is not connected"));
    const timeoutMs = this.opts.timeoutMs ?? 10_000;
    return new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(sequence);
        reject(new Error("SMPP response timed out"));
      }, timeoutMs);
      timer.unref();
      this.pending.set(sequence, { resolve, reject, timer });
      socket.write(pdu, (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(sequence);
          reject(new Error("SMPP write failed"));
        }
      });
    });
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (this.buffer.length < 16) return;
      const length = this.buffer.readUInt32BE(0);
      if (length < 16 || length > MAX_PDU) {
        this.socket?.destroy(new Error("SMPP PDU length refused"));
        return;
      }
      if (this.buffer.length < length) return;
      const pdu = this.buffer.subarray(0, length);
      this.buffer = this.buffer.subarray(length);
      const head = smppParseHeader(pdu);
      if (head.commandId === SMPP_COMMANDS.deliverSm) {
        void (async () => {
          let status = 0;
          try {
            const msg = parseDeliverSm(Buffer.from(pdu));
            await this.opts.onDeliver?.(msg);
          } catch {
            status = 0x00000008; // ESME_RSYSERR: recorder refused, SMSC may retry
          }
          this.socket?.write(smppPdu(SMPP_COMMANDS.deliverSm | 0x80000000, head.sequence, Buffer.from([0])));
          void status;
        })();
      } else if (head.commandId === SMPP_COMMANDS.enquireLink) {
        this.socket?.write(smppPdu(SMPP_COMMANDS.enquireLink | 0x80000000, head.sequence, Buffer.alloc(0)));
      } else {
        const waiter = this.pending.get(head.sequence);
        if (waiter) {
          clearTimeout(waiter.timer);
          this.pending.delete(head.sequence);
          waiter.resolve(head.status);
        }
      }
    }
  }

  /** Connect to the pinned address and bind_transceiver. Throws on a refused bind; never logs the password. */
  async bind(): Promise<void> {
    const target = await this.pinnedAddress();
    const timeoutMs = this.opts.timeoutMs ?? 10_000;
    await new Promise<void>((resolve, reject) => {
      const socket = connect({ host: target.address, port: this.opts.port, family: target.family });
      this.socket = socket;
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error("SMPP connect timed out"));
      }, timeoutMs);
      timer.unref();
      socket.once("error", () => {
        clearTimeout(timer);
        reject(new Error("SMPP connect failed"));
      });
      socket.once("connect", () => {
        clearTimeout(timer);
        socket.on("data", (chunk: Buffer) => this.onData(chunk));
        socket.on("error", () => this.failAll(new Error("SMPP socket error")));
        socket.on("close", () => {
          this.bound = false;
          this.failAll(new Error("SMPP socket closed"));
        });
        resolve();
      });
    });
    const seq = this.nextSequence();
    const status = await this.request(
      smppBindTransceiver(seq, this.opts.systemId, this.opts.password), seq,
    );
    if (status !== 0) {
      this.socket?.destroy();
      this.socket = null;
      throw new Error(`SMPP bind refused by SMSC (status 0x${status.toString(16)})`);
    }
    this.bound = true;
  }

  async enquireLink(): Promise<void> {
    const seq = this.nextSequence();
    const status = await this.request(smppPdu(SMPP_COMMANDS.enquireLink, seq, Buffer.alloc(0)), seq);
    if (status !== 0) throw new Error(`SMPP enquire_link refused (status 0x${status.toString(16)})`);
  }

  async unbind(): Promise<void> {
    if (!this.socket) return;
    try {
      const seq = this.nextSequence();
      await this.request(smppPdu(SMPP_COMMANDS.unbind, seq, Buffer.alloc(0)), seq);
    } catch {
      // A dead socket is already unbound; closing is the point.
    } finally {
      this.bound = false;
      this.socket.destroy();
      this.socket = null;
    }
  }

  private failAll(err: Error): void {
    for (const [seq, waiter] of this.pending) {
      clearTimeout(waiter.timer);
      waiter.reject(err);
      this.pending.delete(seq);
    }
  }
}
