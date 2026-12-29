import { lookup } from "node:dns/promises";
import { connect, isIP, type Socket } from "node:net";
import { connect as tlsConnect, type ConnectionOptions as TlsConnectionOptions } from "node:tls";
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
 * With tls on (Settings smpp_tls) the socket is TLS 1.2+ to the same
 * pinned address, certificate verified against the configured host name
 * (SNI + hostname check), never a silent fall-back to plain SMPP.
 */
interface SmppClientOptions {
  host: string;
  port: number;
  systemId: string;
  password: string;
  timeoutMs?: number;
  /** TLS to the SMSC, certificate verified against host. Default plain. */
  tls?: boolean;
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
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT shared address space
    if (a === 192 && b === 88) return true; // 6to4 relay anycast (deprecated)
    if (a === 198 && (b === 18 || b === 51)) return true;
    if (a === 203 && b === 0) return true;
    return false;
  }
  if (isIP(addr) === 6) {
    const low = addr.toLowerCase().split("%")[0]!;
    if (low.startsWith("::ffff:") && isIP(low.slice(7)) === 4) {
      return smppAddressBlocked(low.slice(7), allowLoopback);
    }
    // Expand to 8 groups so 0:0:0:0:0:0:0:1 and ::ffff:7f00:1 cannot slip
    // past a string comparison with "::1".
    const halves = low.split("::");
    if (halves.length > 2) return true;
    const head = halves[0] ? halves[0].split(":") : [];
    const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
    if (halves.length === 1 && head.length !== 8) return true;
    const groups = [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail]
      .map((g) => parseInt(g || "0", 16));
    if (groups.length !== 8 || groups.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff)) return true;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as number[];
    if (groups.every((g) => g === 0)) return true; // :: unspecified
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) {
      return !allowLoopback; // ::1 in any spelling
    }
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      return smppAddressBlocked(`${g6! >> 8}.${g6! & 0xff}.${g7! >> 8}.${g7! & 0xff}`, allowLoopback);
    }
    if ((g0! & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((g0! & 0xff00) === 0xff00) return true; // multicast
    if (g0 === 0x2001 && g1 === 0x0db8) return true; // documentation
    if (g0 === 0x0100 && (g1! & 0xffc0) === 0) return true; // 100::/64 discard-only (approx. by first groups)
    return false;
  }
  return true;
}

export class SmppClient {
  private socket: Socket | null = null;
  private buffer = Buffer.alloc(0);
  private sequence = 0;
  private pending = new Map<number, {
    expect: number; resolve: (status: number) => void; reject: (e: Error) => void; timer: NodeJS.Timeout;
  }>();
  bound = false;

  constructor(private readonly opts: SmppClientOptions) {}

  private async pinnedAddress(): Promise<{ address: string; family: 4 | 6 }> {
    const host = this.opts.host.trim().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    const hostLow = host.toLowerCase();
    if (!host || hostLow === "localhost" || hostLow.endsWith(".localhost")
      || hostLow === "metadata.google.internal") {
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

  private request(pdu: Buffer, sequence: number, expect: number): Promise<number> {
    const socket = this.socket;
    if (!socket) return Promise.reject(new Error("SMPP socket is not connected"));
    const timeoutMs = this.opts.timeoutMs ?? 10_000;
    return new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(sequence);
        reject(new Error("SMPP response timed out"));
      }, timeoutMs);
      timer.unref();
      this.pending.set(sequence, { expect, resolve, reject, timer });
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
          this.socket?.write(smppPdu(
            (SMPP_COMMANDS.deliverSm | 0x80000000) >>> 0, head.sequence, Buffer.from([0]), status,
          ));
        })();
      } else if (head.commandId === SMPP_COMMANDS.enquireLink) {
        this.socket?.write(smppPdu((SMPP_COMMANDS.enquireLink | 0x80000000) >>> 0, head.sequence, Buffer.alloc(0)));
      } else {
        const waiter = this.pending.get(head.sequence);
        if (waiter && (head.commandId === waiter.expect || head.commandId === 0x80000000)) {
          // 0x80000000 is generic_nack: a refusal of the request itself.
          clearTimeout(waiter.timer);
          this.pending.delete(head.sequence);
          waiter.resolve(head.commandId === 0x80000000 && head.status === 0 ? 0x00000008 : head.status);
        }
      }
    }
  }

  /** Connect to the pinned address and bind_transceiver. Throws on a refused bind; never logs the password. */
  async bind(): Promise<void> {
    const target = await this.pinnedAddress();
    const timeoutMs = this.opts.timeoutMs ?? 10_000;
    await new Promise<void>((resolve, reject) => {
      const hostName = this.opts.host.trim().replace(/^\[|\]$/g, "").replace(/\.$/, "");
      const tlsOptions: TlsConnectionOptions = {
        host: target.address, port: this.opts.port, family: target.family,
        rejectUnauthorized: true, minVersion: "TLSv1.2",
        ...(isIP(hostName) ? {} : { servername: hostName }),
      };
      const socket: Socket = this.opts.tls
        ? tlsConnect(tlsOptions)
        : connect({ host: target.address, port: this.opts.port, family: target.family });
      this.socket = socket;
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error("SMPP connect timed out"));
      }, timeoutMs);
      timer.unref();
      socket.once("error", () => {
        clearTimeout(timer);
        reject(new Error(this.opts.tls ? "SMPP TLS connect failed" : "SMPP connect failed"));
      });
      socket.once(this.opts.tls ? "secureConnect" : "connect", () => {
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
    let status: number;
    try {
      status = await this.request(
        smppBindTransceiver(seq, this.opts.systemId, this.opts.password), seq,
        (SMPP_COMMANDS.bindTransceiver | 0x80000000) >>> 0,
      );
    } catch (e) {
      this.socket?.destroy();
      this.socket = null;
      throw e;
    }
    if (status !== 0) {
      this.socket?.destroy();
      this.socket = null;
      throw new Error(`SMPP bind refused by SMSC (status 0x${status.toString(16)})`);
    }
    this.bound = true;
  }

  async enquireLink(): Promise<void> {
    const seq = this.nextSequence();
    const status = await this.request(
      smppPdu(SMPP_COMMANDS.enquireLink, seq, Buffer.alloc(0)), seq,
      (SMPP_COMMANDS.enquireLink | 0x80000000) >>> 0,
    );
    if (status !== 0) throw new Error(`SMPP enquire_link refused (status 0x${status.toString(16)})`);
  }

  async unbind(): Promise<void> {
    if (!this.socket) return;
    try {
      const seq = this.nextSequence();
      await this.request(
        smppPdu(SMPP_COMMANDS.unbind, seq, Buffer.alloc(0)), seq,
        (SMPP_COMMANDS.unbind | 0x80000000) >>> 0,
      );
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
