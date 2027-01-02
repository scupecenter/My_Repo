/**
 * Native SIP stack (999840, package 53): a real SIP user agent for the PBX
 * integration — REGISTER with digest authentication, OPTIONS probe, INVITE
 * with SDP offer, ACK, BYE and CANCEL, plus an inbound listener that
 * answers INVITE/OPTIONS/BYE. UDP, TCP and TLS transports; the registrar
 * host is resolved once and pinned to a validated address (private
 * addresses refused unless the admin explicitly allows a LAN PBX in
 * Settings), so a DNS answer can never steer the socket elsewhere.
 * No secret is logged or returned; the SIP password lives in the sealed
 * PBX envelope and is used only for the digest response.
 */
import { createHash, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { createSocket, type Socket as UdpSocket } from 'node:dgram';
import { connect as tcpConnect, createServer as tcpServer, isIP, type Server as TcpServer, type Socket as TcpSocket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

export type SipTransport = 'udp' | 'tcp' | 'tls';

export interface SipMessage {
  startLine: string;
  method: string | null;
  status: number | null;
  reason: string;
  uri: string;
  headers: Map<string, string>;
  body: string;
}

const header = (m: SipMessage, name: string): string => m.headers.get(name.toLowerCase()) ?? '';

export function parseSipMessage(raw: string): SipMessage | null {
  const splitAt = raw.indexOf('\r\n\r\n');
  const head = splitAt >= 0 ? raw.slice(0, splitAt) : raw;
  const body = splitAt >= 0 ? raw.slice(splitAt + 4) : '';
  const lines = head.split('\r\n');
  const startLine = lines[0]?.trim() ?? '';
  if (!startLine) return null;
  const headers = new Map<string, string>();
  let lastKey = '';
  for (const line of lines.slice(1)) {
    if (/^[ \t]/.test(line) && lastKey) {
      headers.set(lastKey, `${headers.get(lastKey)} ${line.trim()}`);
      continue;
    }
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    lastKey = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    headers.set(lastKey, headers.has(lastKey) ? `${headers.get(lastKey)}, ${value}` : value);
  }
  const response = /^SIP\/2\.0\s+(\d{3})\s*(.*)$/.exec(startLine);
  if (response) {
    return {
      startLine, method: null, status: Number(response[1]), reason: response[2] ?? '',
      uri: '', headers, body,
    };
  }
  const request = /^([A-Z]+)\s+(\S+)\s+SIP\/2\.0$/.exec(startLine);
  if (!request) return null;
  return {
    startLine, method: request[1]!, status: null, reason: '', uri: request[2]!, headers, body,
  };
}

export function buildSipRequest(
  method: string, uri: string, headers: Record<string, string>, body = '',
): string {
  const lines = [`${method} ${uri} SIP/2.0`];
  for (const [k, v] of Object.entries(headers)) lines.push(`${k}: ${v}`);
  if (body && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    lines.push('Content-Type: application/sdp');
  }
  lines.push(`Content-Length: ${Buffer.byteLength(body)}`, '', body);
  return lines.join('\r\n');
}

export function buildSipResponse(
  request: SipMessage, status: number, reason: string,
  extra: Record<string, string> = {}, body = '',
): string {
  const headers: Record<string, string> = {
    Via: header(request, 'via'),
    From: header(request, 'from'),
    To: header(request, 'to'),
    'Call-ID': header(request, 'call-id'),
    CSeq: header(request, 'cseq'),
    ...extra,
  };
  if (body && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = 'application/sdp';
  }
  const lines = [`SIP/2.0 ${status} ${reason}`];
  for (const [k, v] of Object.entries(headers)) if (v) lines.push(`${k}: ${v}`);
  lines.push(`Content-Length: ${Buffer.byteLength(body)}`, '', body);
  return lines.join('\r\n');
}

export interface DigestChallenge {
  realm: string; nonce: string; qop: string | null; algorithm: string; opaque?: string | null;
}

export function parseDigestChallenge(value: string): DigestChallenge | null {
  if (!/^\s*Digest\s+/i.test(value)) return null;
  const get = (name: string): string | null => {
    const m = new RegExp(`${name}="([^"]*)"|${name}=([^,\\s]+)`, 'i').exec(value);
    return m ? (m[1] ?? m[2] ?? '') : null;
  };
  const realm = get('realm'); const nonce = get('nonce');
  if (!realm || !nonce) return null;
  const qopRaw = get('qop');
  return {
    realm, nonce,
    qop: qopRaw ? (qopRaw.split(',').map((s) => s.trim()).includes('auth') ? 'auth' : null) : null,
    algorithm: (get('algorithm') ?? 'MD5').toUpperCase(),
    opaque: get('opaque'),
  };
}

const md5 = (s: string): string => createHash('md5').update(s).digest('hex');

/** RFC 3261 digest response (MD5, qop=auth when offered). */
export function digestResponse(
  username: string, password: string, method: string, uri: string,
  challenge: DigestChallenge, cnonce: string, nc = '00000001',
): string {
  const ha1 = md5(`${username}:${challenge.realm}:${password}`);
  const ha2 = md5(`${method}:${uri}`);
  return challenge.qop
    ? md5(`${ha1}:${challenge.nonce}:${nc}:${cnonce}:${challenge.qop}:${ha2}`)
    : md5(`${ha1}:${challenge.nonce}:${ha2}`);
}

export function digestAuthorization(
  username: string, password: string, method: string, uri: string, challenge: DigestChallenge,
): string {
  const cnonce = randomBytes(8).toString('hex');
  const nc = '00000001';
  const response = digestResponse(username, password, method, uri, challenge, cnonce, nc);
  const parts = [
    `Digest username="${username}"`, `realm="${challenge.realm}"`,
    `nonce="${challenge.nonce}"`, `uri="${uri}"`, `response="${response}"`,
    `algorithm=${challenge.algorithm}`,
  ];
  if (challenge.qop) parts.push(`qop=${challenge.qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
  if (challenge.opaque) parts.push(`opaque="${challenge.opaque}"`);
  return parts.join(', ');
}

/** SDP audio offer: PCMU/PCMA + telephone-event, sendrecv. */
export function buildSdpOffer(address: string, rtpPort: number, sessionId = Date.now()): string {
  return [
    'v=0',
    `o=- ${sessionId} ${sessionId} IN IP4 ${address}`,
    's=PBX call',
    `c=IN IP4 ${address}`,
    't=0 0',
    `m=audio ${rtpPort} RTP/AVP 0 8 101`,
    'a=rtpmap:0 PCMU/8000',
    'a=rtpmap:8 PCMA/8000',
    'a=rtpmap:101 telephone-event/8000',
    'a=fmtp:101 0-16',
    'a=sendrecv',
    '',
  ].join('\r\n');
}

export function parseSdpMedia(body: string): { address: string | null; audioPort: number | null; codecs: string[] } {
  const address = /^c=IN IP4 (\S+)/m.exec(body)?.[1] ?? null;
  const media = /^m=audio (\d+) RTP\/AVP (.+)$/m.exec(body);
  return {
    address,
    audioPort: media ? Number(media[1]) : null,
    codecs: media ? media[2]!.trim().split(/\s+/) : [],
  };
}

export function sipUri(user: string, domain: string): string {
  return `sip:${encodeURIComponent(user)}@${domain}`;
}

export function sipUserFromUri(uri: string): string {
  const m = /sip:([^@;>]+)@/i.exec(uri) ?? /<sip:([^@;>]+)>/i.exec(uri);
  return m ? decodeURIComponent(m[1]!) : '';
}

export function isPrivateAddress(addr: string): boolean {
  if (addr === '::1' || addr.startsWith('fe80:') || addr.startsWith('fc') || addr.startsWith('fd')) return true;
  const p = addr.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return true;
  const [a, b] = p as [number, number, number, number];
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && (b === 0 || b === 168))
    || (a === 198 && (b === 18 || b === 19));
}

/** Resolve once and pin: every answer must be acceptable, the socket only
 *  ever connects to the validated address. */
export async function resolveSipHost(host: string, allowPrivate: boolean): Promise<string> {
  if (isIP(host)) {
    if (!allowPrivate && isPrivateAddress(host)) {
      throw new Error('SIP registrar address is private; allow a LAN PBX in Settings to use it');
    }
    return host;
  }
  const answers = await lookup(host, { all: true });
  if (!answers.length) throw new Error('SIP registrar host did not resolve');
  for (const a of answers) {
    if (!allowPrivate && isPrivateAddress(a.address)) {
      throw new Error('SIP registrar resolves to a private address; allow a LAN PBX in Settings to use it');
    }
  }
  return answers[0]!.address;
}

export interface SipAccount {
  registrar: string;
  domain: string;
  username: string;
  password: string;
  extension: string;
  transport: SipTransport;
  port: number;
  allowPrivate: boolean;
  expiresSeconds?: number;
}

export interface SipDialog {
  callId: string;
  localTag: string;
  remoteTag: string;
  remoteUri: string;
  localUri: string;
  cseq: number;
  routeSet: string[];
  status: number;
  remoteSdp: string;
  media: { address: string | null; audioPort: number | null; codecs: string[] };
  rtp?: RtpStats;
}

interface Pending {
  callId: string;
  method: string;
  resolve: (m: SipMessage) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  retransmit?: NodeJS.Timeout;
  raw: string;
  provisional?: (m: SipMessage) => void;
}


/** G.711 mu-law encode of 8 kHz PCM16 samples (RFC 3551 payload type 0). */
export function encodeMuLaw(pcm: Int16Array): Buffer {
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    let v = pcm[i]!;
    const sign = v < 0 ? 0x80 : 0;
    if (v < 0) v = -v;
    if (v > 32635) v = 32635;
    v += 0x84;
    let exp = 7;
    for (let mask = 0x4000; (v & mask) === 0 && exp > 0; mask >>= 1) exp--;
    const mant = (v >> (exp + 3)) & 0x0f;
    out[i] = ~(sign | (exp << 4) | mant) & 0xff;
  }
  return out;
}
/** G.711 mu-law decode to 8 kHz PCM16 samples. */
export function decodeMuLaw(data: Buffer): Int16Array {
  const out = new Int16Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const b = ~data[i]! & 0xff;
    const sign = b & 0x80;
    const exp = (b >> 4) & 0x07;
    const mant = b & 0x0f;
    let v = ((mant << 3) + 0x84) << exp;
    v -= 0x84;
    out[i] = sign ? -v : v;
  }
  return out;
}
/** G.711 A-law encode (payload type 8). */
export function encodeALaw(pcm: Int16Array): Buffer {
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    let v = pcm[i]!;
    const sign = v >= 0 ? 0x80 : 0;
    if (v < 0) v = -v;
    if (v > 32256) v = 32256;
    let exp = 7;
    for (let mask = 0x4000; (v & mask) === 0 && exp > 0; mask >>= 1) exp--;
    const mant = exp === 0 ? (v >> 4) & 0x0f : (v >> (exp + 3)) & 0x0f;
    out[i] = (sign | (exp << 4) | mant) ^ 0x55;
  }
  return out;
}
export function decodeALaw(data: Buffer): Int16Array {
  const out = new Int16Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const b = data[i]! ^ 0x55;
    const sign = b & 0x80;
    const exp = (b >> 4) & 0x07;
    const mant = b & 0x0f;
    const v = exp === 0 ? (mant << 4) + 8 : ((mant << 4) + 0x108) << (exp - 1);
    out[i] = sign ? v : -v;
  }
  return out;
}

export interface RtpStats {
  localPort: number; remoteAddress: string | null; remotePort: number | null;
  codec: 'PCMU' | 'PCMA'; packetsSent: number; packetsReceived: number;
  bytesSent: number; bytesReceived: number; lastSequence: number | null; lostPackets: number; sendErrors: number;
}

/**
 * One real RTP media session (RFC 3550): a bound UDP socket whose actual
 * port goes into the SDP, G.711 audio packetised in 20 ms frames,
 * telephone-event DTMF (RFC 4733, payload 101) and RTCP sender reports
 * on the adjacent port. Received audio is decoded to PCM16 and handed to
 * onAudio; nothing is faked -- no socket, no SDP port.
 */
export class RtpSession {
  private socket: UdpSocket | null = null;
  private rtcp: UdpSocket | null = null;
  private seq = Math.floor(Math.random() * 0xffff);
  private timestamp = Math.floor(Math.random() * 0xffffffff) >>> 0;
  private readonly ssrc = randomBytes(4).readUInt32BE(0);
  private remote: { address: string; port: number } | null = null;
  private codec: 'PCMU' | 'PCMA' = 'PCMU';
  private sent = 0; private received = 0; private bytesSent = 0; private bytesReceived = 0;
  private lastSeq: number | null = null; private lost = 0; private sendErrors = 0;
  private rtcpTimer: NodeJS.Timeout | null = null;
  onAudio: ((pcm: Int16Array, meta: { sequence: number; timestamp: number; ssrc: number }) => void) | null = null;
  onDtmf: ((digit: string) => void) | null = null;

  async bind(address = '0.0.0.0'): Promise<number> {
    if (this.socket) return this.socket.address().port;
    for (let attempt = 0; attempt < 20; attempt++) {
      const socket = createSocket(address.includes(':') ? 'udp6' : 'udp4');
      try {
        await new Promise<void>((resolve, reject) => {
          socket.once('error', reject);
          socket.bind(0, address, () => resolve());
        });
        // RTP/RTCP pair: RTCP takes localPort+1 when free (best effort).
        const rtcp = createSocket(address.includes(':') ? 'udp6' : 'udp4');
        rtcp.on('error', () => undefined);
        rtcp.bind(socket.address().port + 1, address, () => undefined);
        this.socket = socket; this.rtcp = rtcp;
        socket.on('message', (data, rinfo) => this.onPacket(data, rinfo.address, rinfo.port));
        socket.on('error', () => undefined);
        return socket.address().port;
      } catch { socket.close(); }
    }
    throw new Error('RTP UDP bind failed');
  }
  get localPort(): number { return this.socket?.address().port ?? 0; }
  /** Point the session at the SDP answer's media endpoint; codec from its first G.711 payload. */
  connect(remoteAddress: string, remotePort: number, codecs: string[] = ['0']): void {
    this.remote = { address: remoteAddress, port: remotePort };
    this.codec = codecs.includes('0') || !codecs.includes('8') ? 'PCMU' : 'PCMA';
    if (!this.rtcpTimer) {
      this.rtcpTimer = setInterval(() => this.sendRtcpReport(), 5000);
      this.rtcpTimer.unref?.();
    }
  }
  private packet(payloadType: number, payload: Buffer, marker = false): Buffer {
    const head = Buffer.alloc(12);
    head[0] = 0x80; head[1] = (marker ? 0x80 : 0) | payloadType;
    head.writeUInt16BE(this.seq & 0xffff, 2);
    head.writeUInt32BE(this.timestamp >>> 0, 4);
    head.writeUInt32BE(this.ssrc, 8);
    this.seq = (this.seq + 1) & 0xffff;
    return Buffer.concat([head, payload]);
  }
  /** Send PCM16 8 kHz audio as 20 ms G.711 RTP frames to the connected peer. */
  sendAudio(pcm: Int16Array): number {
    if (!this.socket || !this.remote) return 0;
    let frames = 0;
    for (let off = 0; off < pcm.length; off += 160) {
      const chunk = pcm.subarray(off, Math.min(off + 160, pcm.length));
      const padded = chunk.length === 160 ? chunk : (() => { const b = new Int16Array(160); b.set(chunk); return b; })();
      const payload = this.codec === 'PCMU' ? encodeMuLaw(padded) : encodeALaw(padded);
      const pkt = this.packet(this.codec === 'PCMU' ? 0 : 8, payload, frames === 0);
      this.timestamp = (this.timestamp + 160) >>> 0;
      this.socket.send(pkt, this.remote.port, this.remote.address, (e) => { if (e) this.sendErrors++; });
      this.sent++; this.bytesSent += pkt.length; frames++;
    }
    return frames;
  }
  /** RFC 4733 telephone-event DTMF (payload 101), three end packets. */
  sendDtmf(digit: string): boolean {
    if (!this.socket || !this.remote) return false;
    const code = '0123456789*#ABCD'.indexOf(digit.toUpperCase());
    if (code < 0) return false;
    for (let i = 0; i < 3; i++) {
      const payload = Buffer.from([code, 0x8a, 0x03, 0x20]); // end bit, volume 10, duration 800
      const pkt = this.packet(101, payload, i === 0);
      this.socket.send(pkt, this.remote.port, this.remote.address, (e) => { if (e) this.sendErrors++; });
      this.sent++; this.bytesSent += pkt.length;
    }
    this.timestamp = (this.timestamp + 800) >>> 0;
    return true;
  }
  private sendRtcpReport(): void {
    if (!this.rtcp || !this.remote) return;
    const pkt = Buffer.alloc(28);
    pkt[0] = 0x80; pkt[1] = 200; pkt.writeUInt16BE(6, 2); pkt.writeUInt32BE(this.ssrc, 4);
    const now = Date.now() / 1000 + 2208988800;
    pkt.writeUInt32BE(Math.floor(now) >>> 0, 8);
    pkt.writeUInt32BE(Math.floor((now % 1) * 0x100000000) >>> 0, 12);
    pkt.writeUInt32BE(this.timestamp >>> 0, 16);
    pkt.writeUInt32BE(this.sent >>> 0, 20);
    pkt.writeUInt32BE(this.bytesSent >>> 0, 24);
    this.rtcp.send(pkt, this.remote.port + 1, this.remote.address);
  }
  private onPacket(data: Buffer, address: string, port: number): void {
    if (data.length < 12 || (data[0]! >> 6) !== 2) return;
    // Symmetric RTP: learn the peer endpoint from its first packet.
    if (!this.remote) this.connect(address, port);
    const pt = data[1]! & 0x7f;
    const seq = data.readUInt16BE(2);
    if (this.lastSeq !== null) {
      const gap = (seq - this.lastSeq - 1 + 0x10000) % 0x10000;
      if (gap < 0x8000) this.lost += gap;
    }
    this.lastSeq = seq;
    this.received++; this.bytesReceived += data.length;
    const payload = data.subarray(12);
    if (pt === 101 && payload.length >= 1) {
      if ((payload[1]! & 0x80) !== 0) this.onDtmf?.('0123456789*#ABCD'[payload[0]!] ?? '');
      return;
    }
    const pcm = pt === 8 ? decodeALaw(payload) : decodeMuLaw(payload);
    this.onAudio?.(pcm, { sequence: seq, timestamp: data.readUInt32BE(4), ssrc: data.readUInt32BE(8) });
  }
  stats(): RtpStats {
    return {
      localPort: this.localPort, remoteAddress: this.remote?.address ?? null,
      remotePort: this.remote?.port ?? null, codec: this.codec,
      packetsSent: this.sent, packetsReceived: this.received,
      bytesSent: this.bytesSent, bytesReceived: this.bytesReceived,
      lastSequence: this.lastSeq, lostPackets: this.lost, sendErrors: this.sendErrors,
    };
  }
  close(): void {
    if (this.rtcpTimer) clearInterval(this.rtcpTimer);
    this.rtcpTimer = null;
    this.socket?.close(); this.rtcp?.close();
    this.socket = null; this.rtcp = null; this.remote = null;
  }
}

/**
 * One SIP user agent bound to one account. Transactions retransmit on UDP
 * (T1 doubling), digest challenges are answered once per request, and an
 * INVITE dialog stays open for BYE until hangup.
 */
export class SipClient {
  private udp: UdpSocket | null = null;
  private stream: TcpSocket | null = null;
  private buffer = '';
  private readonly pending = new Map<string, Pending>();
  private cseq = Math.floor(Math.random() * 1000) + 1;
  private localAddress = '127.0.0.1';
  private localPort = 0;
  private pinnedAddress = '';
  readonly dialogs = new Map<string, SipDialog>();
  private readonly rtpSessions = new Map<string, RtpSession>();

  constructor(private readonly account: SipAccount) {}

  private branch(): string {
    return `z9hG4bK${randomBytes(8).toString('hex')}`;
  }

  private via(): string {
    const transport = this.account.transport.toUpperCase();
    return `SIP/2.0/${transport} ${this.localAddress}:${this.localPort};branch=${this.branch()};rport`;
  }

  async connect(timeoutMs = 10_000): Promise<void> {
    if (this.udp || this.stream) return;
    this.pinnedAddress = await resolveSipHost(this.account.registrar, this.account.allowPrivate);
    const port = this.account.port || (this.account.transport === 'tls' ? 5061 : 5060);
    if (this.account.transport === 'udp') {
      const socket = createSocket(this.pinnedAddress.includes(':') ? 'udp6' : 'udp4');
      this.udp = socket;
      socket.on('message', (data) => this.onData(data.toString('utf8')));
      socket.on('error', () => undefined);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('SIP UDP bind timed out')), timeoutMs);
        socket.bind(0, () => {
          clearTimeout(timer);
          const addr = socket.address();
          this.localPort = addr.port;
          this.localAddress = addr.address === '0.0.0.0' ? this.pinnedAddress : addr.address;
          resolve();
        });
      });
      return;
    }
    const socket = this.account.transport === 'tls'
      ? tlsConnect({ host: this.pinnedAddress, port, servername: this.account.registrar, rejectUnauthorized: true })
      : tcpConnect({ host: this.pinnedAddress, port });
    this.stream = socket as TcpSocket;
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => this.onData(chunk));
    socket.on('error', () => undefined);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('SIP connection timed out')), timeoutMs);
      socket.once(this.account.transport === 'tls' ? 'secureConnect' : 'connect', () => {
        clearTimeout(timer);
        this.localAddress = socket.localAddress ?? this.pinnedAddress;
        this.localPort = socket.localPort ?? 0;
        resolve();
      });
      socket.once('error', (e: Error) => { clearTimeout(timer); reject(e); });
    });
  }

  close(): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      if (p.retransmit) clearInterval(p.retransmit);
      p.reject(new Error('SIP client closed'));
    }
    this.pending.clear();
    this.udp?.close();
    this.stream?.destroy();
    this.udp = null;
    this.stream = null;
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    for (;;) {
      const splitAt = this.buffer.indexOf('\r\n\r\n');
      if (splitAt < 0) return;
      const head = this.buffer.slice(0, splitAt);
      const lengthMatch = /^content-length:\s*(\d+)/im.exec(head) ?? /^l:\s*(\d+)/im.exec(head);
      const length = lengthMatch ? Number(lengthMatch[1]) : 0;
      if (this.buffer.length < splitAt + 4 + length) return;
      const raw = this.buffer.slice(0, splitAt + 4 + length);
      this.buffer = this.buffer.slice(splitAt + 4 + length);
      const message = parseSipMessage(raw);
      if (!message || message.status === null) continue;
      const callId = header(message, 'call-id');
      const cseqMethod = header(message, 'cseq').split(/\s+/)[1] ?? '';
      const pending = this.pending.get(`${callId}:${cseqMethod}`);
      if (!pending) continue;
      if (message.status < 200) {
        pending.provisional?.(message);
        continue;
      }
      this.pending.delete(`${callId}:${cseqMethod}`);
      clearTimeout(pending.timer);
      if (pending.retransmit) clearInterval(pending.retransmit);
      pending.resolve(message);
    }
  }

  private sendRaw(raw: string): void {
    const port = this.account.port || (this.account.transport === 'tls' ? 5061 : 5060);
    if (this.udp) this.udp.send(raw, port, this.pinnedAddress);
    else this.stream?.write(raw);
  }

  private transact(
    method: string, uri: string, headers: Record<string, string>, body = '',
    opts: { timeoutMs?: number; provisional?: (m: SipMessage) => void; callId?: string; cseq?: number } = {},
  ): Promise<SipMessage> {
    const callId = opts.callId ?? headers['Call-ID'] ?? `${randomBytes(12).toString('hex')}@${this.account.domain}`;
    const cseq = opts.cseq ?? ++this.cseq;
    const raw = buildSipRequest(method, uri, {
      Via: this.via(),
      'Max-Forwards': '70',
      ...headers,
      'Call-ID': callId,
      CSeq: `${cseq} ${method}`,
      'User-Agent': 'TelecomALM-PBX/1.0',
    }, body);
    const timeoutMs = opts.timeoutMs ?? 15_000;
    return new Promise<SipMessage>((resolve, reject) => {
      const key = `${callId}:${method}`;
      const timer = setTimeout(() => {
        this.pending.delete(key);
        reject(new Error(`SIP ${method} timed out`));
      }, timeoutMs);
      const pending: Pending = {
        callId, method, resolve, reject, timer, raw, provisional: opts.provisional,
      };
      if (this.account.transport === 'udp') {
        let delay = 500;
        const again = (): void => {
          pending.retransmit = setTimeout(() => {
            this.sendRaw(raw);
            delay = Math.min(delay * 2, 4000);
            again();
          }, delay);
        };
        again();
      }
      this.pending.set(key, pending);
      this.sendRaw(raw);
    });
  }

  /** One request with a single digest-auth retry on 401/407. */
  private async request(
    method: string, uri: string, headers: Record<string, string>, body = '',
    opts: { timeoutMs?: number; provisional?: (m: SipMessage) => void } = {},
  ): Promise<SipMessage> {
    await this.connect(opts.timeoutMs);
    const withCallId = {
      ...headers,
      'Call-ID': headers['Call-ID'] ?? `${randomBytes(12).toString('hex')}@${this.account.domain}`,
    };
    const first = await this.transact(method, uri, withCallId, body, opts);
    if (first.status !== 401 && first.status !== 407) return first;
    const challenge = parseDigestChallenge(
      header(first, 'www-authenticate') || header(first, 'proxy-authenticate'));
    if (!challenge) return first;
    const authHeader = first.status === 407 ? 'Proxy-Authorization' : 'Authorization';
    return this.transact(method, uri, {
      ...withCallId,
      [authHeader]: digestAuthorization(this.account.username, this.account.password, method, uri, challenge),
    }, body, opts);
  }

  private identityHeaders(toUri: string, localTag: string): Record<string, string> {
    const from = sipUri(this.account.extension || this.account.username, this.account.domain);
    return {
      From: `<${from}>;tag=${localTag}`,
      To: `<${toUri}>`,
      Contact: `<sip:${this.account.extension || this.account.username}@${this.localAddress}:${this.localPort};transport=${this.account.transport}>`,
    };
  }

  /** REGISTER (Expires 0 unregisters). Returns the registrar's answer. */
  async register(expiresSeconds?: number): Promise<{ status: number; expires: number }> {
    const expires = expiresSeconds ?? this.account.expiresSeconds ?? 3600;
    const uri = `sip:${this.account.domain}`;
    const tag = randomBytes(6).toString('hex');
    const res = await this.request('REGISTER', uri, {
      ...this.identityHeaders(uri, tag),
      Expires: String(expires),
      Allow: 'INVITE, ACK, BYE, CANCEL, OPTIONS, REGISTER',
    });
    const granted = /expires=(\d+)/i.exec(header(res, 'contact'));
    return { status: res.status ?? 0, expires: granted ? Number(granted[1]) : expires };
  }

  async unregister(): Promise<void> {
    await this.register(0).catch((err) => { console.warn('sip-client.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
  }

  /** OPTIONS probe: proves the registrar/PBX answers SIP at all. */
  async options(): Promise<{ status: number; allow: string }> {
    const uri = `sip:${this.account.domain}`;
    const tag = randomBytes(6).toString('hex');
    const res = await this.request('OPTIONS', uri, {
      ...this.identityHeaders(uri, tag),
      Accept: 'application/sdp',
    });
    return { status: res.status ?? 0, allow: header(res, 'allow') };
  }

  /**
   * INVITE a destination. On 200 the ACK is sent and the dialog is kept
   * for bye(); on a final error the ACK for the error response is sent
   * and the status is returned, never hidden.
   */
  async invite(destination: string, opts: {
    callerId?: string; timeoutMs?: number;
    onProvisional?: (dialog: SipDialog) => void;
    onAudio?: (pcm: Int16Array) => void;
    onDtmf?: (digit: string) => void;
  } = {}): Promise<SipDialog> {
    const remoteUri = sipUri(destination, this.account.domain);
    const localTag = randomBytes(6).toString('hex');
    const callId = `${randomBytes(12).toString('hex')}@${this.account.domain}`;
    const rtp = new RtpSession();
    const rtpPort = await rtp.bind();
    if (opts.onAudio) rtp.onAudio = (pcm) => opts.onAudio!(pcm);
    if (opts.onDtmf) rtp.onDtmf = opts.onDtmf;
    this.rtpSessions.set(callId, rtp);
    const headers = this.identityHeaders(remoteUri, localTag);
    if (opts.callerId) headers['P-Asserted-Identity'] = `<${sipUri(opts.callerId, this.account.domain)}>`;
    const cseq = ++this.cseq;
    const localUri = sipUri(this.account.extension || this.account.username, this.account.domain);
    const snapshot = (m: SipMessage): SipDialog => ({
      callId, localTag,
      remoteTag: /tag=([^;\s]+)/.exec(header(m, 'to'))?.[1] ?? '',
      remoteUri, localUri,
      cseq: Number(header(m, 'cseq').split(/\s+/)[0]) || cseq,
      routeSet: header(m, 'record-route') ? [header(m, 'record-route')] : [],
      status: m.status ?? 0,
      remoteSdp: m.body ?? '',
      media: parseSdpMedia(m.body ?? ''),
    });
    const res = await this.request('INVITE', remoteUri, { ...headers, 'Call-ID': callId },
      buildSdpOffer(this.localAddress, rtpPort), {
        timeoutMs: opts.timeoutMs ?? 60_000,
        // A ringing (1xx) dialog is handed to the caller at once, so the
        // hangup door can CANCEL it before any final response arrives.
        provisional: (m) => opts.onProvisional?.(snapshot(m)),
      });
    const dialog = snapshot(res);
    // ACK: for 2xx it is a new transaction in the dialog; for errors it
    // completes the INVITE transaction. Either way it is sent once here.
    const ackHeaders: Record<string, string> = {
      Via: this.via(), 'Max-Forwards': '70',
      From: headers.From!, To: header(res, 'to') || headers.To!,
      'Call-ID': callId, CSeq: `${dialog.cseq} ACK`,
      Contact: headers.Contact!,
    };
    if (dialog.routeSet.length) ackHeaders.Route = dialog.routeSet.join(', ');
    this.sendRaw(buildSipRequest('ACK', remoteUri, ackHeaders));
    if (dialog.status >= 200 && dialog.status < 300) {
      if (dialog.media.address && dialog.media.audioPort) rtp.connect(dialog.media.address, dialog.media.audioPort, dialog.media.codecs);
      dialog.rtp = rtp.stats();
      this.dialogs.set(callId, dialog);
    } else { rtp.close(); this.rtpSessions.delete(callId); }
    return dialog;
  }

  /** The live dialog for a call id, when the INVITE was answered. */
  dialog(callId: string): SipDialog | undefined {
    const d = this.dialogs.get(callId);
    if (d) d.rtp = this.rtpSessions.get(callId)?.stats() ?? d.rtp;
    return d;
  }
  /** Send PCM16 8 kHz audio into an answered call's RTP session. */
  sendCallAudio(callId: string, pcm: Int16Array): number {
    return this.rtpSessions.get(callId)?.sendAudio(pcm) ?? 0;
  }
  sendCallDtmf(callId: string, digit: string): boolean {
    return this.rtpSessions.get(callId)?.sendDtmf(digit) ?? false;
  }

  /** BYE an established dialog (or CANCEL semantics for a ringing one). */
  async bye(callId: string): Promise<{ status: number }> {
    const dialog = this.dialogs.get(callId);
    if (!dialog) return { status: 481 };
    const cseq = ++this.cseq;
    const headers: Record<string, string> = {
      From: `<${dialog.localUri}>;tag=${dialog.localTag}`,
      To: `<${dialog.remoteUri}>${dialog.remoteTag ? `;tag=${dialog.remoteTag}` : ''}`,
      Contact: `<sip:${this.account.extension || this.account.username}@${this.localAddress}:${this.localPort};transport=${this.account.transport}>`,
      'Call-ID': callId,
    };
    if (dialog.routeSet.length) headers.Route = dialog.routeSet.join(', ');
    try {
      const res = await this.transact('BYE', dialog.remoteUri, headers, '', { callId, cseq });
      return { status: res.status ?? 0 };
    } finally {
      this.dialogs.delete(callId);
      this.rtpSessions.get(callId)?.close();
      this.rtpSessions.delete(callId);
    }
  }

  /** CANCEL a still-ringing INVITE transaction. */
  async cancel(callId: string, destination: string, inviteCseq: number, localTag: string,
    remoteTag = ''): Promise<{ status: number }> {
    const remoteUri = sipUri(destination, this.account.domain);
    const headers = this.identityHeaders(remoteUri, localTag);
    if (remoteTag) headers.To = `<${remoteUri}>;tag=${remoteTag}`;
    const res = await this.transact('CANCEL', remoteUri, { ...headers, 'Call-ID': callId }, '',
      { callId, cseq: inviteCseq });
    return { status: res.status ?? 0 };
  }
}

export interface InboundSipCall {
  callId: string;
  fromNumber: string;
  toNumber: string;
  sdp: string;
}

export interface SipListenerHandlers {
  onInvite: (call: InboundSipCall) => Promise<void> | void;
  onBye: (call: InboundSipCall) => Promise<void> | void;
  onCancel?: (call: InboundSipCall) => Promise<void> | void;
  onAudio?: (call: InboundSipCall, pcm: Int16Array) => void;
  onDtmf?: (call: InboundSipCall, digit: string) => void;
}

/**
 * Inbound SIP listener (UDP + TCP): answers OPTIONS, accepts INVITE with
 * 180 Ringing then 200 OK + SDP answer, acknowledges ACK, ends on BYE and
 * CANCEL. Recording the call is the handler's job (the PBX doors); this
 * class only speaks SIP.
 */
export class SipListener {
  private udp: UdpSocket | null = null;
  private tcp: TcpServer | null = null;
  private readonly dialogs = new Map<string, InboundSipCall & { localTag: string }>();
  private readonly rtpSessions = new Map<string, RtpSession>();

  constructor(
    private readonly opts: { port: number; domain: string; extension: string },
    private readonly handlers: SipListenerHandlers,
  ) {}

  async start(): Promise<void> {
    if (this.udp || this.tcp) return;
    const udp = createSocket('udp4');
    this.udp = udp;
    udp.on('message', (data, rinfo) => {
      void this.handle(data.toString('utf8'), (raw) => udp.send(raw, rinfo.port, rinfo.address));
    });
    udp.on('error', () => undefined);
    await new Promise<void>((resolve, reject) => {
      udp.once('error', reject);
      udp.bind(this.opts.port, () => resolve());
    });
    const tcp = tcpServer((socket) => {
      socket.setEncoding('utf8');
      let buffer = '';
      socket.on('data', (chunk: string) => {
        buffer += chunk;
        for (;;) {
          const splitAt = buffer.indexOf('\r\n\r\n');
          if (splitAt < 0) return;
          const head = buffer.slice(0, splitAt);
          const length = Number(/^content-length:\s*(\d+)/im.exec(head)?.[1] ?? 0);
          if (buffer.length < splitAt + 4 + length) return;
          const raw = buffer.slice(0, splitAt + 4 + length);
          buffer = buffer.slice(splitAt + 4 + length);
          void this.handle(raw, (out) => socket.write(out));
        }
      });
      socket.on('error', () => undefined);
    });
    this.tcp = tcp;
    await new Promise<void>((resolve, reject) => {
      tcp.once('error', reject);
      tcp.listen(udp.address().port, () => resolve());
    });
  }

  /** The bound UDP/TCP port (0 before start). */
  port(): number {
    return this.udp?.address().port ?? this.opts.port;
  }

  async stop(): Promise<void> {
    this.udp?.close();
    this.udp = null;
    await new Promise<void>((resolve) => {
      if (!this.tcp) return resolve();
      this.tcp.close(() => resolve());
      this.tcp = null;
    });
    this.dialogs.clear();
    for (const rtp of this.rtpSessions.values()) rtp.close();
    this.rtpSessions.clear();
  }
  sendCallAudio(callId: string, pcm: Int16Array): number { return this.rtpSessions.get(callId)?.sendAudio(pcm) ?? 0; }
  rtpStats(callId: string): RtpStats | null { return this.rtpSessions.get(callId)?.stats() ?? null; }

  private async handle(raw: string, reply: (raw: string) => void): Promise<void> {
    const req = parseSipMessage(raw);
    if (!req || !req.method) return;
    const callId = header(req, 'call-id');
    const call: InboundSipCall = {
      callId,
      fromNumber: sipUserFromUri(header(req, 'from')),
      toNumber: sipUserFromUri(header(req, 'to')) || sipUserFromUri(req.uri),
      sdp: req.body,
    };
    switch (req.method) {
      case 'OPTIONS':
        reply(buildSipResponse(req, 200, 'OK', {
          Allow: 'INVITE, ACK, BYE, CANCEL, OPTIONS',
          Accept: 'application/sdp',
        }));
        return;
      case 'INVITE': {
        const localTag = randomBytes(6).toString('hex');
        this.dialogs.set(callId, { ...call, localTag });
        const to = header(req, 'to').includes('tag=')
          ? header(req, 'to') : `${header(req, 'to')};tag=${localTag}`;
        reply(buildSipResponse(req, 180, 'Ringing', { To: to }));
        await this.handlers.onInvite(call);
        const rtp = new RtpSession();
        const rtpPort = await rtp.bind();
        const remoteMedia = parseSdpMedia(req.body);
        if (remoteMedia.address && remoteMedia.audioPort) rtp.connect(remoteMedia.address, remoteMedia.audioPort, remoteMedia.codecs);
        if (this.handlers.onAudio) rtp.onAudio = (pcm) => this.handlers.onAudio!(call, pcm);
        if (this.handlers.onDtmf) rtp.onDtmf = (digit) => this.handlers.onDtmf!(call, digit);
        this.rtpSessions.set(callId, rtp);
        reply(buildSipResponse(req, 200, 'OK', {
          To: to,
          Contact: `<sip:${this.opts.extension}@${this.opts.domain}:${this.opts.port}>`,
          Allow: 'INVITE, ACK, BYE, CANCEL, OPTIONS',
        }, buildSdpOffer(this.opts.domain, rtpPort)));
        return;
      }
      case 'ACK':
        return;
      case 'BYE': {
        reply(buildSipResponse(req, 200, 'OK'));
        const known = this.dialogs.get(callId);
        this.dialogs.delete(callId);
        this.rtpSessions.get(callId)?.close(); this.rtpSessions.delete(callId);
        await this.handlers.onBye(known ?? call);
        return;
      }
      case 'CANCEL': {
        reply(buildSipResponse(req, 200, 'OK'));
        const known = this.dialogs.get(callId);
        this.dialogs.delete(callId);
        this.rtpSessions.get(callId)?.close(); this.rtpSessions.delete(callId);
        await this.handlers.onCancel?.(known ?? call);
        return;
      }
      case 'REGISTER':
        reply(buildSipResponse(req, 405, 'Method Not Allowed', { Allow: 'INVITE, ACK, BYE, CANCEL, OPTIONS' }));
        return;
      default:
        reply(buildSipResponse(req, 405, 'Method Not Allowed', { Allow: 'INVITE, ACK, BYE, CANCEL, OPTIONS' }));
    }
  }
}
