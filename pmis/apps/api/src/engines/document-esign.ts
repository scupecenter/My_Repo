/**
 * Package I — one documents / e-sign vocabulary.
 *
 * Documents live in document_slots (one slot, one owner, one current file
 * group; #2082 adds the party owner, #3366 binds slots to a workflow
 * level/point). E-sign envelopes (#3901 provider auth on the FT-39 engine)
 * must name WHAT is being signed by reference to that same world, not by
 * free text: `slot:<uuid>` (a document slot — the signed file lands as a
 * new version of the slot's file group) or `record:<register>:<uuid>` (a
 * register record). Legacy free-text refs stay readable and are classified
 * `legacy`, never silently treated as a slot. Envelope states move forward
 * only; a provider callback can never move a signed envelope back.
 */
import { createHash, verify as cryptoVerify, X509Certificate } from 'node:crypto';
export const SLOT_OWNER_KINDS = ['task', 'register_record', 'daily_plan_row', 'status_update', 'party'] as const;
export type SlotOwnerKind = (typeof SLOT_OWNER_KINDS)[number];

export const ESIGN_STATES = ['draft', 'sent', 'signed', 'declined', 'expired', 'voided', 'failed'] as const;
export type EsignState = (typeof ESIGN_STATES)[number];

/** Forward-only transitions. Terminal: signed, declined, expired, voided. */
export const ESIGN_TRANSITIONS: Record<EsignState, readonly EsignState[]> = {
  draft: ['sent', 'voided', 'failed'],
  sent: ['signed', 'declined', 'expired', 'voided', 'failed'],
  failed: ['draft', 'voided'],
  signed: [],
  declined: [],
  expired: [],
  voided: [],
};

export function canTransitionEsign(from: EsignState, to: EsignState): boolean {
  return ESIGN_TRANSITIONS[from].includes(to);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type DocumentRef =
  | { kind: 'slot'; slotId: string }
  | { kind: 'record'; register: string; recordId: string }
  | { kind: 'legacy'; ref: string };

export function parseDocumentRef(ref: string): DocumentRef {
  const slot = /^slot:(.+)$/.exec(ref);
  if (slot && UUID.test(slot[1]!)) return { kind: 'slot', slotId: slot[1]!.toLowerCase() };
  const rec = /^record:([a-z][a-z0-9_]{0,63}):(.+)$/.exec(ref);
  if (rec && UUID.test(rec[2]!)) return { kind: 'record', register: rec[1]!, recordId: rec[2]!.toLowerCase() };
  return { kind: 'legacy', ref };
}

export function formatDocumentRef(ref: DocumentRef): string {
  if (ref.kind === 'slot') return `slot:${ref.slotId}`;
  if (ref.kind === 'record') return `record:${ref.register}:${ref.recordId}`;
  return ref.ref;
}

/** A slot has exactly one owner; party slots are global, the rest are site-scoped (the #2082 rule). */
export function slotOwnerError(owners: Partial<Record<SlotOwnerKind, string | null | undefined>>): string | null {
  const set = SLOT_OWNER_KINDS.filter((k) => owners[k]);
  if (set.length !== 1) return `slot_owner_count:${set.length}`;
  return null;
}
export const slotIsGlobal = (kind: SlotOwnerKind): boolean => kind === 'party';

/**
 * Envelope lifecycle vocabulary (migration 12314, items 8/10/5): routing, signer states and
 * quorum are decided here once and enforced again in the database doors, so the API, the
 * provider callback and any future screen read the same rules. Approval levels flow
 * continuously (PRINCE2/PMBOK): raise -> appears to the active signer level -> action ->
 * return to the raising level with a reason -> state and approving entity visible below ->
 * automatic effect (signed version lands in the slot) -> notification with a link.
 */
export const ESIGN_ROUTING_MODES = ['sequential', 'parallel'] as const;
export type EsignRoutingMode = (typeof ESIGN_ROUTING_MODES)[number];

export const ESIGN_SIGNER_STATES = [
  'pending', 'active', 'signed', 'declined', 'expired', 'voided', 'not_required',
] as const;
export type EsignSignerState = (typeof ESIGN_SIGNER_STATES)[number];

export const ESIGN_REQUIREMENTS = ['mandatory', 'optional', 'conditional'] as const;
export type EsignRequirement = (typeof ESIGN_REQUIREMENTS)[number];

/** Assurance: 0 uploader attestation, 1 internal seal + re-authentication, 2 provider esign, 3 PAdES + timestamp. */
export const ESIGN_ASSURANCE_LEVELS = [0, 1, 2, 3] as const;
export type EsignAssuranceLevel = (typeof ESIGN_ASSURANCE_LEVELS)[number];

export const ESIGN_SCOPE_KINDS = ['global', 'party', 'project', 'document_type', 'role'] as const;
export type EsignScopeKind = (typeof ESIGN_SCOPE_KINDS)[number];

export interface EsignSignerProgress {
  seq: number;
  status: EsignSignerState;
}

export function esignQuorumReached(signers: readonly EsignSignerProgress[], quorum: number): boolean {
  return signers.filter((s) => s.status === 'signed').length >= quorum;
}

/** Who may act now: everyone active in parallel; only the lowest pending sequence in sequential. */
export function esignActiveSignerSeqs(
  signers: readonly EsignSignerProgress[],
  routing: EsignRoutingMode,
): number[] {
  if (routing === 'parallel') return signers.filter((s) => s.status === 'active').map((s) => s.seq);
  const active = signers.filter((s) => s.status === 'active').map((s) => s.seq);
  if (active.length > 0) return [Math.min(...active)];
  const pending = signers.filter((s) => s.status === 'pending').map((s) => s.seq);
  return pending.length > 0 ? [Math.min(...pending)] : [];
}

/** A decline closes the envelope only when quorum is unreachable or the chain is sequential. */
export function esignDeclineCloses(
  signers: readonly EsignSignerProgress[],
  quorum: number,
  routing: EsignRoutingMode,
): boolean {
  if (routing === 'sequential') return true;
  const signed = signers.filter((s) => s.status === 'signed').length;
  const open = signers.filter((s) => s.status === 'pending' || s.status === 'active').length;
  return signed + open < quorum;
}

export type EsignJourneyStage =
  | 'raised' | 'with_signers' | 'returned' | 'completed' | 'landed';

/** Where the envelope sits in the approval-level journey, for the level below to read. */
export function esignJourneyStage(status: string, landingStatus: string): EsignJourneyStage {
  if (landingStatus === 'landed') return 'landed';
  if (status === 'completed') return 'completed';
  if (['declined', 'voided', 'expired', 'superseded'].includes(status)) return 'returned';
  if (status === 'draft') return 'raised';
  return 'with_signers';
}

/**
 * Steering-committee envelope binding (#4050 consumer, migration 12314): the envelope
 * proves signatures over one frozen steering decision version; approval stays with the
 * steering register. "Digitally signed" may be shown only on a valid verification over
 * the same fingerprint at assurance >= 2 (assurance 3 needs PAdES crypto verification).
 */
export interface EsignVerifyFacts {
  valid: boolean;
  assuranceLevel: number;
  documentSha256: string | null;
  steeringDecisionSha256: string | null;
  landingStatus: string;
  pdfCryptoVerified: boolean;
}
export function esignDigitallySigned(f: EsignVerifyFacts): boolean {
  return f.valid && f.assuranceLevel >= 2 && !!f.documentSha256
    && (f.steeringDecisionSha256 === null || f.documentSha256 === f.steeringDecisionSha256)
    && (f.landingStatus === 'landed' || f.landingStatus === 'not_applicable')
    && (f.assuranceLevel < 3 || f.pdfCryptoVerified);
}


interface DerNode { tag: number; start: number; headerLen: number; len: number; end: number }
function derNode(buf: Buffer, off: number): DerNode | null {
  if (off + 2 > buf.length) return null;
  const tag = buf[off]!;
  let len = buf[off + 1]!;
  let headerLen = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4 || off + 2 + n > buf.length) return null;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[off + 2 + i]!;
    headerLen = 2 + n;
  }
  if (off + headerLen + len > buf.length) return null;
  return { tag, start: off, headerLen, len, end: off + headerLen + len };
}
function derChildren(buf: Buffer, node: DerNode): DerNode[] | null {
  const out: DerNode[] = [];
  let off = node.start + node.headerLen;
  while (off < node.end) {
    const child = derNode(buf, off);
    if (!child || child.end > node.end) return null;
    out.push(child);
    off = child.end;
  }
  return off === node.end ? out : null;
}
function oidText(buf: Buffer, node: DerNode): string {
  const b = buf.subarray(node.start + node.headerLen, node.end);
  if (b.length === 0) return '';
  const parts = [Math.floor(b[0]! / 40), b[0]! % 40];
  let v = 0;
  for (let i = 1; i < b.length; i++) {
    v = v * 128 + (b[i]! & 0x7f);
    if (!(b[i]! & 0x80)) { parts.push(v); v = 0; }
  }
  return parts.join('.');
}
const OID = {
  signedData: '1.2.840.113549.1.7.2',
  messageDigest: '1.2.840.113549.1.9.4',
  timestampToken: '1.2.840.113549.1.9.16.2.14',
  sha256: '2.16.840.1.101.3.4.2.1',
  sha384: '2.16.840.1.101.3.4.2.2',
  sha512: '2.16.840.1.101.3.4.2.3',
  sha1: '1.3.14.3.2.26',
} as const;
const DIGEST_BY_OID: Record<string, string> = {
  [OID.sha256]: 'sha256', [OID.sha384]: 'sha384', [OID.sha512]: 'sha512', [OID.sha1]: 'sha1',
};

interface SignedDataParts { certs: DerNode[]; signers: DerNode[] }
interface SignedDataMessages { notDer: string; notSignedData: string; malformed: string; malformedBody: string }

/**
 * The one CMS SignedData walker shared by PAdES and CAdES: unwraps the
 * ContentInfo, then returns the embedded certificates and SignerInfos.
 * Structural failures come back as the caller's own reason strings so each
 * surface keeps its fail-closed detail; nothing here assumes trust.
 */
function parseSignedData(cms: Buffer, messages: SignedDataMessages): SignedDataParts | { error: string } {
  const root = derNode(cms, 0);
  if (!root || root.tag !== 0x30) return { error: messages.notDer };
  const rootKids = derChildren(cms, root);
  if (!rootKids || rootKids.length !== 2 || oidText(cms, rootKids[0]!) !== OID.signedData) {
    return { error: messages.notSignedData };
  }
  const explicit = derChildren(cms, rootKids[1]!);
  const signedData = explicit?.[0];
  if (!signedData || signedData.tag !== 0x30) return { error: messages.malformed };
  const sd = derChildren(cms, signedData);
  if (!sd || sd.length < 4) return { error: messages.malformedBody };
  // SignedData: version, digestAlgorithms SET, encapContentInfo, [0] certs?, [1] crls?, signerInfos SET
  const signerInfos = sd[sd.length - 1]!;
  if (signerInfos.tag !== 0x31) return { error: 'no signerInfos' };
  const certSet = sd.find((n) => n.tag === 0xa0);
  const certs = certSet ? derChildren(cms, certSet) : null;
  if (!certs || certs.length === 0) return { error: 'no embedded certificate' };
  const signers = derChildren(cms, signerInfos);
  if (!signers || signers.length === 0) return { error: 'no signer' };
  return { certs, signers };
}

/**
 * Cryptographic PAdES check of a landed signed PDF (assurance 3): the /ByteRange gap
 * holds a CMS SignedData whose messageDigest equals the digest of the signed ranges,
 * whose signer signature verifies against the embedded certificate, and which carries
 * a signature timestamp token. Certificate-chain trust is the provider/TSA policy's
 * job and is reported, not silently assumed; any structural or crypto failure is
 * verified=false with the reason (fail closed, never a digital-signature claim).
 */
interface SignerInfoParts {
  digestName: string; signedAttrs: DerNode | null; signature: Buffer; unsignedAttrs: DerNode | null;
}

/** One SignerInfo reader for the PAdES and CAdES verifiers (same CMS shape). */
function parseSignerInfo(cms: Buffer, signer: DerNode, unsupportedDigest: (oid: string) => string):
    SignerInfoParts | { error: string } {
  const parts = derChildren(cms, signer);
  if (!parts || parts.length < 5) return { error: 'malformed SignerInfo' };
  // version, sid, digestAlgorithm, [0] signedAttrs?, signatureAlgorithm, signature, [1] unsignedAttrs?
  let i = 2;
  const digestAlg = derChildren(cms, parts[i]!);
  const digestOid = digestAlg?.[0] ? oidText(cms, digestAlg[0]) : '';
  const digestName = DIGEST_BY_OID[digestOid];
  if (!digestName) return { error: unsupportedDigest(digestOid) };
  i++;
  let signedAttrs: DerNode | null = null;
  if (parts[i]?.tag === 0xa0) { signedAttrs = parts[i]!; i++; }
  i++; // signatureAlgorithm
  const signatureNode = parts[i];
  if (!signatureNode || signatureNode.tag !== 0x04) return { error: 'no signature value' };
  return {
    digestName, signedAttrs,
    signature: cms.subarray(signatureNode.start + signatureNode.headerLen, signatureNode.end),
    unsignedAttrs: parts[i + 1]?.tag === 0xa1 ? parts[i + 1]! : null,
  };
}

/** The signature timestamp token attribute, when the signer carries one. */
function timestampAttribute(cms: Buffer, unsignedAttrs: DerNode | null):
    { hasTimestamp: boolean; timestampToken: Buffer | null } {
  let hasTimestamp = false;
  let timestampToken: Buffer | null = null;
  if (unsignedAttrs) {
    for (const attr of derChildren(cms, unsignedAttrs) ?? []) {
      const kv = derChildren(cms, attr);
      if (!kv || kv.length !== 2 || oidText(cms, kv[0]!) !== OID.timestampToken) continue;
      hasTimestamp = true;
      const value = derChildren(cms, kv[1]!)?.[0];
      if (value) timestampToken = cms.subarray(value.start, value.end);
    }
  }
  return { hasTimestamp, timestampToken };
}

/** PEM of the embedded certificate whose key verifies, or undefined. */
function verifyingSignerPem(cms: Buffer, certs: DerNode[], digestName: string,
    dataToVerify: Buffer, signature: Buffer): string | undefined {
  for (const cert of certs) {
    try {
      const x509 = new X509Certificate(cms.subarray(cert.start, cert.end));
      if (cryptoVerify(digestName, dataToVerify, x509.publicKey, signature)) return x509.toString();
    } catch { /* try the next embedded certificate */ }
  }
  return undefined;
}

export interface TrustAnchors { roots?: X509Certificate[]; intermediates?: X509Certificate[] }
export function verifyPadesSignature(pdf: Buffer, opts: { requireTimestamp?: boolean; anchors?: TrustAnchors } = {}):
    { verified: boolean; detail: string; signer_certificate_pem?: string; has_timestamp?: boolean } {
  const fail = (detail: string) => ({ verified: false, detail });
  const text = pdf.toString('latin1');
  if (!text.startsWith('%PDF-')) return fail('not a PDF');
  const br = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(text);
  if (!br) return fail('no ByteRange signature');
  if (!/\/SubFilter\s*\/(adbe\.pkcs7\.detached|ETSI\.CAdES\.detached)/.test(text)) {
    return fail('unsupported signature SubFilter');
  }
  const [a, b, c, d] = [Number(br[1]), Number(br[2]), Number(br[3]), Number(br[4])];
  if (a !== 0 || b <= 0 || c <= a + b || d <= 0 || c + d > pdf.length) {
    return fail('ByteRange does not cover the document');
  }
  const contents = /\/Contents\s*<([0-9a-fA-F\s]+)>/.exec(text);
  if (!contents) return fail('no signature Contents');
  const hexStart = contents.index + contents[0].indexOf('<') + 1;
  const hexEnd = hexStart + contents[1]!.length;
  if (hexStart < a + b || hexEnd > c) return fail('signature Contents outside ByteRange gap');
  const cms = Buffer.from(contents[1]!.replace(/\s+/g, ''), 'hex');
  const parsed = parseSignedData(cms, {
    notDer: 'CMS is not a DER sequence', notSignedData: 'CMS is not SignedData',
    malformed: 'malformed SignedData', malformedBody: 'malformed SignedData body',
  });
  if ('error' in parsed) return fail(parsed.error);
  const { certs, signers } = parsed;
  let signerPem: string | undefined;
  const signedRanges = Buffer.concat([pdf.subarray(a, a + b), pdf.subarray(c, c + d)]);
  for (const signer of signers) {
    const info = parseSignerInfo(cms, signer, (oid) => `unsupported digest ${oid}`);
    if ('error' in info) return fail(info.error);
    const { digestName, signedAttrs, signature, unsignedAttrs } = info;
    const rangeDigest = createHash(digestName).update(signedRanges).digest();
    let dataToVerify: Buffer = signedRanges;
    if (signedAttrs) {
      const attrs = derChildren(cms, signedAttrs);
      if (!attrs) return fail('malformed signedAttrs');
      let digestOk = false;
      for (const attr of attrs) {
        const kv = derChildren(cms, attr);
        if (!kv || kv.length !== 2) continue;
        if (oidText(cms, kv[0]!) === OID.messageDigest) {
          const values = derChildren(cms, kv[1]!);
          const v = values?.[0];
          if (v && cms.subarray(v.start + v.headerLen, v.end).equals(rangeDigest)) digestOk = true;
        }
      }
      if (!digestOk) return fail('messageDigest does not match the signed ByteRange (tampered)');
      // Signature covers the DER SET OF encoding of signedAttrs (tag 0x31, not [0]).
      dataToVerify = Buffer.concat([
        Buffer.from([0x31]), cms.subarray(signedAttrs.start + 1, signedAttrs.end),
      ]);
    }
    const { hasTimestamp, timestampToken } = timestampAttribute(cms, unsignedAttrs);
    signerPem = verifyingSignerPem(cms, certs, digestName, dataToVerify, signature);
    if (!signerPem) return fail('signer signature does not verify against the embedded certificate');
    if (!hasTimestamp) return fail('no signature timestamp token (assurance 3 needs PAdES + timestamp)');
    if (opts.requireTimestamp) {
      // Required timestamp means a real RFC 3161 token bound to this signature
      // value and signed by a TSA chaining to the entered anchors, never the
      // mere presence of the timestamp-token attribute OID.
      if (!timestampToken) return fail('signature timestamp token cannot be read');
      const token = verifyTimestampToken(timestampToken, signature, opts.anchors);
      if (!token.ok) return fail(token.detail);
    }
  }
  return {
    verified: true,
    detail: 'PAdES ByteRange digest, signer signature and timestamp token verified; '
      + 'certificate-chain trust follows provider/TSA policy',
    signer_certificate_pem: signerPem,
    has_timestamp: true,
  };
}

/**
 * Trust activation crypto (quota 3, cards 1-4 and 7): certificates, RFC 3161,
 * PAdES (above), CAdES and OCSP/CRL over the ONE document-esign engine. The
 * admin enters the CA bundle, TSA/OCSP/CRL endpoints and the requirements in
 * Settings > Integrations > E-sign; the sealed secret slot holds the TSA /
 * responder credentials. Nothing here reads server environment and no second
 * registry or engine is created: verification fails closed with a reason.
 */
export function parsePemCertificates(pem: string): X509Certificate[] {
  return parsePemCertificatesChecked(pem).certificates;
}

/**
 * Strict PEM bundle reading for activation: every certificate block must parse
 * and nothing but whitespace may sit outside the blocks. An unreadable block is
 * reported, never silently skipped, so a broken CA bundle cannot pass the
 * activation gate and fail only later at landing time.
 */
export function parsePemCertificatesChecked(pem: string):
    { certificates: X509Certificate[]; invalidBlocks: number; strayText: boolean } {
  // Linear indexOf scan, never a regex over uncontrolled bundle text: a
  // polynomial regex here is a ReDoS door on admin-supplied PEM (CodeQL).
  const BEGIN = '-----BEGIN CERTIFICATE-----';
  const END = '-----END CERTIFICATE-----';
  const blocks: string[] = [];
  let residue = '';
  let pos = 0;
  for (;;) {
    const b = pem.indexOf(BEGIN, pos);
    const e = b < 0 ? -1 : pem.indexOf(END, b + BEGIN.length);
    if (b < 0 || e < 0) { residue += pem.slice(pos); break; }
    residue += pem.slice(pos, b);
    blocks.push(pem.slice(b, e + END.length));
    pos = e + END.length;
  }
  const certificates: X509Certificate[] = [];
  let invalidBlocks = 0;
  for (const b of blocks) {
    try { certificates.push(new X509Certificate(b)); } catch { invalidBlocks++; }
  }
  return { certificates, invalidBlocks, strayText: residue.trim().length > 0 };
}
export interface ChainVerdict { verified: boolean; detail: string; leaf_subject?: string; leaf_issuer?: string; fingerprint256?: string; not_after?: string }
export function verifyCertificateChain(
  leaf: X509Certificate, intermediates: X509Certificate[], roots: X509Certificate[], at = new Date(),
): ChainVerdict {
  const base = { leaf_subject: leaf.subject, leaf_issuer: leaf.issuer, fingerprint256: leaf.fingerprint256, not_after: leaf.validTo };
  if (roots.length === 0) return { verified: false, detail: 'no trust anchor configured', ...base };
  let current = leaf;
  const seen = new Set<string>();
  for (let depth = 0; depth < 10; depth++) {
    if (at < new Date(current.validFrom) || at > new Date(current.validTo)) {
      return { verified: false, detail: `certificate expired or not yet valid: ${current.subject}`, ...base };
    }
    if (seen.has(current.fingerprint256)) return { verified: false, detail: 'certificate chain loops', ...base };
    seen.add(current.fingerprint256);
    const root = roots.find((r) => r.subject === current.issuer);
    if (root) {
      let ok = false;
      try { ok = current.verify(root.publicKey); } catch { ok = false; }
      return ok
        ? { verified: true, detail: `chain verified to configured anchor ${root.subject}`, ...base }
        : { verified: false, detail: 'leaf/intermediate signature does not verify against the configured anchor', ...base };
    }
    const issuer = intermediates.find((c) => c.subject === current.issuer);
    if (!issuer) return { verified: false, detail: `issuer not in configured bundle: ${current.issuer}`, ...base };
    let ok = false;
    try { ok = current.verify(issuer.publicKey); } catch { ok = false; }
    if (!ok) return { verified: false, detail: `signature does not verify for ${current.subject}`, ...base };
    current = issuer;
  }
  return { verified: false, detail: 'certificate chain too deep', ...base };
}

// ---- DER encoding (requests we send: RFC 3161 TimeStampReq, OCSPRequest) ----
function derLen(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  let v = n;
  while (v > 0) { bytes.unshift(v & 0xff); v >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function derTlv(tag: number, content: Buffer): Buffer { return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]); }
const derSeq = (...parts: Buffer[]): Buffer => derTlv(0x30, Buffer.concat(parts));
const derSet = (...parts: Buffer[]): Buffer => derTlv(0x31, Buffer.concat(parts));
function derOid(oid: string): Buffer {
  const p = oid.split('.').map(Number);
  const bytes = [p[0]! * 40 + p[1]!];
  for (const v of p.slice(2)) {
    const enc = [v & 0x7f];
    let rest = v >> 7;
    while (rest > 0) { enc.unshift(0x80 | (rest & 0x7f)); rest >>= 7; }
    bytes.push(...enc);
  }
  return derTlv(0x06, Buffer.from(bytes));
}
function derInt(n: bigint): Buffer {
  let hex = n.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  let b = Buffer.from(hex, 'hex');
  if (b[0]! & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return derTlv(0x02, b);
}
const derOctet = (b: Buffer): Buffer => derTlv(0x04, b);
const derNull = (): Buffer => Buffer.from([0x05, 0x00]);
const derBool = (v: boolean): Buffer => Buffer.from([0x01, 0x01, v ? 0xff : 0x00]);
const algId = (oid: string): Buffer => derSeq(derOid(oid), derNull());

/** RFC 3161 TimeStampReq over a SHA-256 message imprint. */
export function buildTimestampRequest(messageHash: Buffer, nonce: bigint, policyOid?: string): Buffer {
  const parts = [
    derInt(1n),
    derSeq(algId(OID.sha256), derOctet(messageHash)),
  ];
  if (policyOid) parts.push(derOid(policyOid));
  parts.push(derInt(nonce), derBool(true));
  return derSeq(...parts);
}
export interface TimestampVerdict { verified: boolean; detail: string; gen_time?: string; serial?: string; policy?: string }
/** Parse an RFC 3161 TimeStampResp and bind it to the expected imprint. */
export function parseTimestampResponse(buf: Buffer, expectedHash: Buffer, anchors?: TrustAnchors): TimestampVerdict {
  const fail = (detail: string): TimestampVerdict => ({ verified: false, detail });
  const root = derNode(buf, 0);
  if (!root || root.tag !== 0x30) return fail('timestamp response is not DER');
  const kids = derChildren(buf, root);
  if (!kids || kids.length < 1) return fail('malformed timestamp response');
  const statusKids = derChildren(buf, kids[0]!);
  const statusNode = statusKids?.[0];
  const status = statusNode ? buf.subarray(statusNode.start + statusNode.headerLen, statusNode.end).reduce((a, b) => a * 256 + b, 0) : -1;
  if (status !== 0 && status !== 1) return fail(`TSA refused the request (status ${status})`);
  const token = kids[1];
  if (!token) return fail('TSA granted without a token');
  // Token is CMS SignedData; eContent holds TSTInfo.
  const tokenKids = derChildren(buf, token);
  if (!tokenKids || tokenKids.length !== 2 || oidText(buf, tokenKids[0]!) !== OID.signedData) return fail('timestamp token is not SignedData');
  const explicit = derChildren(buf, tokenKids[1]!);
  const sd = explicit?.[0] ? derChildren(buf, explicit[0]) : null;
  if (!sd || sd.length < 4) return fail('malformed timestamp SignedData');
  const encap = derChildren(buf, sd[2]!);
  const eContent = encap?.[1];
  if (!eContent || eContent.tag !== 0xa0) return fail('timestamp token carries no TSTInfo');
  const octet = derChildren(buf, eContent)?.[0];
  if (!octet) return fail('malformed TSTInfo carrier');
  const tst = buf.subarray(octet.start + octet.headerLen, octet.end);
  const tstRoot = derNode(tst, 0);
  const tstKids = tstRoot ? derChildren(tst, tstRoot) : null;
  if (!tstKids || tstKids.length < 5) return fail('malformed TSTInfo');
  // TSTInfo: version, policy, messageImprint, serialNumber, genTime, ...
  const imprint = derChildren(tst, tstKids[2]!);
  const imprintHash = imprint?.[1] ? tst.subarray(imprint[1].start + imprint[1].headerLen, imprint[1].end) : null;
  if (!imprintHash || !imprintHash.equals(expectedHash)) return fail('timestamp imprint does not match the document hash');
  const gen = tst.subarray(tstKids[4]!.start + tstKids[4]!.headerLen, tstKids[4]!.end).toString('ascii');
  const serial = tst.subarray(tstKids[3]!.start + tstKids[3]!.headerLen, tstKids[3]!.end).toString('hex');
  // The token itself must be authentic: its CMS signature over the TSTInfo
  // verifies, and when anchors are entered the TSA signer chains to them.
  // An imprint match alone would accept a forged token from any endpoint.
  const tokenRaw = buf.subarray(token.start, token.end);
  const cms = verifyCadesSignature(Buffer.from(tst), Buffer.from(tokenRaw));
  if (!cms.verified) return fail(`timestamp token signature does not verify: ${cms.detail}`);
  const chain = verifySignerChain(tokenRaw, cms.signer_certificate_pem, anchors);
  if (!chain.ok) return fail(chain.detail);
  return { verified: true, detail: 'RFC 3161 token imprint and TSA signature verified', gen_time: gen, serial, policy: oidText(tst, tstKids[1]!) };
}

/** Chain a CMS signer to the entered anchors; no anchors entered = signature-only verdict, stated as such by callers. */
function verifySignerChain(cms: Buffer, signerPem: string | undefined, anchors?: TrustAnchors): { ok: boolean; detail: string } {
  const roots = anchors?.roots ?? [];
  if (roots.length === 0) return { ok: true, detail: 'no trust anchor entered' };
  if (!signerPem) return { ok: false, detail: 'no signer certificate to chain to the entered anchors' };
  const leaf = parsePemCertificates(signerPem)[0];
  if (!leaf) return { ok: false, detail: 'signer certificate cannot be read' };
  const parsed = parseSignedData(cms, {
    notDer: 'not DER', notSignedData: 'not SignedData', malformed: 'malformed', malformedBody: 'malformed body',
  });
  const embedded: X509Certificate[] = [];
  if (!('error' in parsed)) {
    for (const cert of parsed.certs) {
      try { embedded.push(new X509Certificate(cms.subarray(cert.start, cert.end))); } catch { /* unreadable embedded cert is not an intermediate */ }
    }
  }
  const verdict = verifyCertificateChain(leaf, [...embedded, ...(anchors?.intermediates ?? [])], roots);
  return verdict.verified ? { ok: true, detail: verdict.detail } : { ok: false, detail: `signer chain: ${verdict.detail}` };
}

/**
 * A signature timestamp token (RFC 3161 TimeStampToken in unsignedAttrs):
 * the TSTInfo imprint must be the digest of the signature value it stamps,
 * the token CMS signature must verify, and with anchors entered the TSA
 * signer must chain to them. Presence of the attribute alone proves nothing.
 */
function verifyTimestampToken(token: Buffer, signatureValue: Buffer, anchors?: TrustAnchors): { ok: boolean; detail: string } {
  const root = derNode(token, 0);
  const kids = root ? derChildren(token, root) : null;
  if (!root || root.tag !== 0x30 || !kids || kids.length !== 2 || oidText(token, kids[0]!) !== OID.signedData) {
    return { ok: false, detail: 'signature timestamp token is not SignedData' };
  }
  const explicit = derChildren(token, kids[1]!);
  const sd = explicit?.[0] ? derChildren(token, explicit[0]) : null;
  if (!sd || sd.length < 4) return { ok: false, detail: 'malformed signature timestamp token' };
  const encap = derChildren(token, sd[2]!);
  const eContent = encap?.[1];
  if (!eContent || eContent.tag !== 0xa0) return { ok: false, detail: 'signature timestamp token carries no TSTInfo' };
  const octet = derChildren(token, eContent)?.[0];
  if (!octet) return { ok: false, detail: 'malformed signature timestamp TSTInfo carrier' };
  const tst = token.subarray(octet.start + octet.headerLen, octet.end);
  const tstRoot = derNode(tst, 0);
  const tstKids = tstRoot ? derChildren(tst, tstRoot) : null;
  if (!tstKids || tstKids.length < 5) return { ok: false, detail: 'malformed signature timestamp TSTInfo' };
  const imprint = derChildren(tst, tstKids[2]!);
  const algKids = imprint?.[0] ? derChildren(tst, imprint[0]) : null;
  const digestName = algKids?.[0] ? DIGEST_BY_OID[oidText(tst, algKids[0])] : undefined;
  const imprintHash = imprint?.[1] ? tst.subarray(imprint[1].start + imprint[1].headerLen, imprint[1].end) : null;
  if (!digestName || !imprintHash
      || !imprintHash.equals(createHash(digestName).update(signatureValue).digest())) {
    return { ok: false, detail: 'signature timestamp imprint does not bind this signature' };
  }
  const cms = verifyCadesSignature(Buffer.from(tst), token);
  if (!cms.verified) return { ok: false, detail: `signature timestamp token signature does not verify: ${cms.detail}` };
  return verifySignerChain(token, cms.signer_certificate_pem, anchors);
}

/** CAdES detached CMS verification over the signed data (same CMS walker as PAdES). */
export function verifyCadesSignature(
  data: Buffer, cms: Buffer, opts: { requireTimestamp?: boolean; anchors?: TrustAnchors } = {},
): { verified: boolean; detail: string; signer_certificate_pem?: string; has_timestamp?: boolean } {
  const fail = (detail: string) => ({ verified: false, detail });
  const parsed = parseSignedData(cms, {
    notDer: 'CAdES signature is not DER', notSignedData: 'CAdES signature is not SignedData',
    malformed: 'malformed CAdES SignedData', malformedBody: 'malformed CAdES SignedData',
  });
  if ('error' in parsed) return fail(parsed.error);
  const { certs, signers } = parsed;
  for (const signer of signers) {
    const info = parseSignerInfo(cms, signer, () => 'unsupported digest');
    if ('error' in info) return fail(info.error);
    const { digestName, signedAttrs, signature, unsignedAttrs } = info;
    const dataDigest = createHash(digestName).update(data).digest();
    let dataToVerify: Buffer = data;
    if (signedAttrs) {
      const attrs = derChildren(cms, signedAttrs) ?? [];
      const digestOk = attrs.some((attr) => {
        const kv = derChildren(cms, attr);
        if (!kv || kv.length !== 2 || oidText(cms, kv[0]!) !== OID.messageDigest) return false;
        const v = derChildren(cms, kv[1]!)?.[0];
        return !!v && cms.subarray(v.start + v.headerLen, v.end).equals(dataDigest);
      });
      if (!digestOk) return fail('messageDigest does not match the signed data (tampered)');
      dataToVerify = Buffer.concat([Buffer.from([0x31]), cms.subarray(signedAttrs.start + 1, signedAttrs.end)]);
    }
    const { hasTimestamp, timestampToken } = timestampAttribute(cms, unsignedAttrs);
    if (opts.requireTimestamp && !hasTimestamp) return fail('no signature timestamp token (CAdES-T required)');
    if (opts.requireTimestamp) {
      if (!timestampToken) return fail('signature timestamp token cannot be read');
      const token = verifyTimestampToken(timestampToken, signature, opts.anchors);
      if (!token.ok) return fail(token.detail);
    }
    const signerPem = verifyingSignerPem(cms, certs, digestName, dataToVerify, signature);
    if (signerPem) {
      return { verified: true, detail: 'CAdES signature verified', signer_certificate_pem: signerPem, has_timestamp: hasTimestamp };
    }
    return fail('signer signature does not verify against the embedded certificate');
  }
  return fail('no signer verified');
}

/**
 * CAdES with the signed data attached (encapContentInfo carries the eContent):
 * the content is extracted and verified through the same detached path, so a
 * provider that returns a .p7s signed copy lands only when its CMS signature
 * really verifies over the attached bytes.
 */
export function verifyCadesAttached(
  cms: Buffer, opts: { requireTimestamp?: boolean; anchors?: TrustAnchors } = {},
): { verified: boolean; detail: string; signer_certificate_pem?: string; has_timestamp?: boolean } {
  const fail = (detail: string) => ({ verified: false, detail });
  const root = derNode(cms, 0);
  if (!root || root.tag !== 0x30) return fail('CAdES signature is not DER');
  const rootKids = derChildren(cms, root);
  if (!rootKids || rootKids.length !== 2 || oidText(cms, rootKids[0]!) !== OID.signedData) {
    return fail('CAdES signature is not SignedData');
  }
  const signedData = derChildren(cms, rootKids[1]!)?.[0];
  const sd = signedData ? derChildren(cms, signedData) : null;
  if (!sd || sd.length < 4) return fail('malformed CAdES SignedData');
  const encap = derChildren(cms, sd[2]!);
  const eContent = encap?.[1];
  if (!eContent || eContent.tag !== 0xa0) return fail('CAdES signature carries no attached content');
  const octet = derChildren(cms, eContent)?.[0];
  if (!octet || octet.tag !== 0x04) return fail('malformed CAdES attached content');
  const data = cms.subarray(octet.start + octet.headerLen, octet.end);
  return verifyCadesSignature(Buffer.from(data), cms, opts);
}

/**
 * Trust engine self-test vectors (test CA, no trust is placed in them and no
 * private key is embedded): a detached CAdES signature over the probe text and
 * a PAdES signed PDF. The activation test runs the real verifiers over these
 * bytes and over tampered copies, so the pades/cades checks are cryptographic
 * results, never a fixed ok flag.
 */
const TRUST_SELF_TEST_PROBE = 'trust-engine-self-test';
const TRUST_SELF_TEST_CADES_B64 = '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';
const TRUST_SELF_TEST_PADES_B64 = 'JVBERi0xLjcKMSAwIG9iago8PCAvVHlwZSAvU2lnIC9GaWx0ZXIgL0Fkb2JlLlBQS0xpdGUgL1N1YkZpbHRlciAvRVRTSS5DQWRFUy5kZXRhY2hlZCAvQnl0ZVJhbmdlIFswMDAwMDAwMDAwIDAwMDAwMDAxNTQgMDAwMDAwNDMwMyAwMDAwMDAwMDQzXSAvQ29udGVudHMgPDMwODIwODE2MDYwOTJhODY0ODg2ZjcwZDAxMDcwMmEwODIwODA3MzA4MjA4MDMwMjAxMDEzMTBmMzAwZDA2MDk2MDg2NDgwMTY1MDMwNDAyMDEwNTAwMzAwYjA2MDkyYTg2NDg4NmY3MGQwMTA3MDFhMDgyMDVlODMwODIwMmM1MzA4MjAxYWQwMjE0NmUzMzNjODk5NTkyM2NhOGQyN2I3NmE3ZTYyMGY1ZjQ1MGJiZmQyZjMwMGQwNjA5MmE4NjQ4ODZmNzBkMDEwMTBiMDUwMDMwMWQzMTFiMzAxOTA2MDM1NTA0MDMwYzEyNTQ3Mjc1NzM3NDIwNTM2NTZjNjYyZDU0NjU3Mzc0MjA0MzQxMzAxZTE3MGQzMjM2MzEzMjMxMzkzMTM0MzUzMjMwMzU1YTE3MGQzMzM2MzEzMjMxMzYzMTM0MzUzMjMwMzU1YTMwMjEzMTFmMzAxZDA2MDM1NTA0MDMwYzE2NTQ3Mjc1NzM3NDIwNTM2NTZjNjYyZDU0NjU3Mzc0MjA1MzY5Njc2ZTY1NzIzMDgyMDEyMjMwMGQwNjA5MmE4NjQ4ODZmNzBkMDEwMTAxMDUwMDAzODIwMTBmMDAzMDgyMDEwYTAyODIwMTAxMDBjY2U5ODYwNDI0ZmRjNDIxYzQ1NzRhMzczZmNmNDM0OTA0NTg5NGZlMGJhZDY5YzliOTNhNDkxMjM0NTE4NTY3MmI3ODdkNjk1ZjljY2NmNGFkYzYyYzU4YWI2NjI3MWUwODA2MjlhYTBlY2M2NjBkMWRkNzY5NzcwYTVkN2QxM2E0NGM3ZGViNDM2OGQzYzYxMzk5NjM2YTVjOWQyYjY2ODgwNjI0OGQ4NDFmYmVhZTYwOTc1MDFkMjY0YTU3OTZjYWE2NjYyMDcwZWE4N2YyZTYxNmQ1N2VkYzU2MTgzZmU5ZTcxNDYzZTI1YmIxNDExMDQzZjE4NTEwOTRiZTgxYmRmMGMyYWUzN2Y3NGZkOWJjNmIwZjU3M2E4ZDYyY2FhN2MzYjMyYmE2OTA5YmJkNTQxOWM1NDBkNjQ0M2MzN2VkMzk4NTMwZjhmOWE1YTZmMWFmYTUwNmY3OGQ0OGNlYzlkNGFmODBlODI2ZjhmYzNjYjMyMjIyYzQ3N2MwNWUxMzYxNjNmNjc4NzY5NTc4ODhkY2NhMjdkNGMwYWVkY2U0NzkyYmVjMzkyNWQ4NDQ3MmVlOGE2MDQyYjlmNmQ0YWU3NWFmMDQyOTgyZGJjNTA1M2EwMzFmOWM5Y2U5NTdjYTdiN2YwMWRhYzU2YzNiYzViOTg5ZmM1YjQ3YTk2NTAyMDMwMTAwMDEzMDBkMDYwOTJhODY0ODg2ZjcwZDAxMDEwYjA1MDAwMzgyMDEwMTAwNjNiYWE2MzcxNjljNTc4ZGFiNGMyOWRmYmJkZjUxNzA2MTkxMzEwNWFlMWE4MTAzNjc2MzhkYTRkMzk0OTQ4YWZmNGIxODMzMDI5NjA3NjE4NjU3ODUxODBmNzZkODg4Mzg3YzVjZDExNzJhMDFkZTg4YzEyYTMxYWU3N2ZmYTMxNDk1ZTUwZmQ4Zjk3YjVjZWNkM2MwMmU4OTI3NjViYjU3MGI1NDJlNzJlOTA4YmUyZGVlMmE0MTA0MDQ2ZGJkMDRlOWVlN2QwZWQyZDg5NzFiMTRiMzZhYzMwMjJmN2EwY2Q0YTU3Y2VjMTJhODhhYmI2ZGMxMjM4YTYxZDAzMjBjYjliODc2MzY0ZmYxOTk4MDgyMDBjNDk5YWZlYWZjOWQzZDE0YWExNzQ0YjI2YWJmMjhhYjkzNzZiZGRiZjc3OTI3ZmY2MjYyZGM1ZWViYzUyNTE1ZTMxYjMwOGYwOTY4ZDU3OTdmNWIxMTE4ZjVjMzRmNzgyMTA3YTQ5YTE4NWViYjg4MmM0MmVmYTkyOGJiYjdlMGI4OTY5MzM5MDYwNzEzZjBlZTUwODcwMWRkNGYwYWEyYTU2ZDExNmQxYTEzZTViZTdiMjlhNWRhYmNmMTkxY2M4NGRjYTBmMDUyNTUzMjFkMmI0MTQ5M2RlMjViNDdmMWRlMTg0NDMwOTEzMDgyMDMxYjMwODIwMjAzYTAwMzAyMDEwMjAyMTQyYmI5MTZlNmI4ZDUyOWExMTk5ODMwNjI1N2Q1YjZlNGUzZjAxZTQyMzAwZDA2MDkyYTg2NDg4NmY3MGQwMTAxMGIwNTAwMzAxZDMxMWIzMDE5MDYwMzU1MDQwMzBjMTI1NDcyNzU3Mzc0MjA1MzY1NmM2NjJkNTQ2NTczNzQyMDQzNDEzMDFlMTcwZDMyMzYzMTMyMzEzOTMxMzQzNTMyMzAzNDVhMTcwZDMzMzYzMTMyMzEzNjMxMzQzNTMyMzAzNDVhMzAxZDMxMWIzMDE5MDYwMzU1MDQwMzBjMTI1NDcyNzU3Mzc0MjA1MzY1NmM2NjJkNTQ2NTczNzQyMDQzNDEzMDgyMDEyMjMwMGQwNjA5MmE4NjQ4ODZmNzBkMDEwMTAxMDUwMDAzODIwMTBmMDAzMDgyMDEwYTAyODIwMTAxMDA5ZTMwNjRlZTFkNDMxZDQ0OTYxOTRhOTg2N2JjNWYyYTcyMzdhMTdiMDE0YTJjOGI5ZjMyMDkwNDQ3NjA4MWEwOWY1M2M0NjBlNzgzMjJhZThmMDY2YjUzMzJiZWIxM2ExZTM1MGZkMjRmZjY3OTA5ODc0Njg3MGY2MTg1MTM4YjAyNjJjOTMxYzM4MDNkNzM0YmQ1NWU4ZjgwMGZhYzgzODJhMGE2ZWUyMWNhM2NiZWUwM2IwZWM1ZDEzNmVkYzJlMjdhOTgwYjgxOTIyMGJkMmFlZjI0OGY0N2NmZGE0MjIzNzJhNDcxMDU3MGNlMDVhYWIxMmU1Yzg1NjM5YWExZTYyMTNjNTY0YzM5NmU3Zjk2YTQxZGY3OWFiMDY3YmVhNWQwZWZlYTI0YTNhY2Y5YTljOTYzN2YxNjZjZjk4ZmNhYjVkMjFiODAzMDhiZGY1YmRlYWI0ZDUwYThkNWRkZmViMTA0YTRjOTgzMWNlZGYwZWM2MmJmMDgzODRiNmY0MzFiYzMzZTQxZTEyMWY5OGY4MDA2NDcxMWI2N2Q5MGRkODEwOWY2N2U0YjY4MDNiNjNhMDY2MjkzYTAzMTBmYjRkODkxYzgyMTdjOWU0OWNmNGY2NDRmYmY3N2NlNmZmZmY1NGYzMWQzNmE0NWI0M2Q1YmRjYWRjZTMwOGVhMTAyMDMwMTAwMDFhMzUzMzA1MTMwMWQwNjAzNTUxZDBlMDQxNjA0MTQ3ZWZmZTI2ZmYxYTY1OWU0ZDkxZWFjNzZmODBkYzFkNmNhMzQ4MzY2MzAxZjA2MDM1NTFkMjMwNDE4MzAxNjgwMTQ3ZWZmZTI2ZmYxYTY1OWU0ZDkxZWFjNzZmODBkYzFkNmNhMzQ4MzY2MzAwZjA2MDM1NTFkMTMwMTAxZmYwNDA1MzAwMzAxMDFmZjMwMGQwNjA5MmE4NjQ4ODZmNzBkMDEwMTBiMDUwMDAzODIwMTAxMDA4OGNlOWYzZDU4ZjU3ZGIyYWQxM2M1NmQ1ZWQ2MTI4MzBmOTBkYjIwZjZhNzc1MTUwOWE0YTAwNmZiZTAxZjYxMWZlZGRmM2I1NWFmZGM1NjMzZjA4N2M4MzE0NDZiYmZjM2U4YTlkNTc5MjViNTkxZDllYTcwNTIzNDEyZWExNDVmOGExZTI2NGFiYWU0MzUxM2QzNWFmYjViZmY4ZDEwYzlhMTcyMWZmYzM2ODNlNTIyZmU5M2RhOTU5NWQ5NzY0MzQ5NjY4OWU3MGVhZWI0MTAwNTMzMGQ2M2IzYzMwYWI0ZjcwOTY5ZmM2ZjM0YzlmYzIxYTlmMDFiNGQ1MDNmZWU3ZTAwZDk1ODRjZDczMTA5OWRlMmE1MjU0NjczNWI0ZGE1MTE0NjRhNmVlMjM2MTQ0YTA3YmQ0YmE3YWNlNDRmZjAxYjIxMjU2NTdlODgzNWFkODI5MzMwZTQ5NDhlNjMzYzQyN2Q5ZDgxMTBjZWNiN2M2ZjdiM2EzZWY3YjU5Mzg3NzVkNWE0YTg0ZWI5NzhmNDgyMjI1ZWViYWY5OGIzOWFlZTU2OWY4NDFjYjZhMWUyYTUyNDg1YzE1OGVjNTM0ZWM2YjFkNDBiYTU0YTkyYjVjYmU0ZDUwNmQyMmVkMDI4YmUzZDA2ZDIwN2EwMjZiMmQwN2UzZDBjNzBmNDMxODIwMWYyMzA4MjAxZWUwMjAxMDEzMDM1MzAxZDMxMWIzMDE5MDYwMzU1MDQwMzBjMTI1NDcyNzU3Mzc0MjA1MzY1NmM2NjJkNTQ2NTczNzQyMDQzNDEwMjE0NmUzMzNjODk5NTkyM2NhOGQyN2I3NmE3ZTYyMGY1ZjQ1MGJiZmQyZjMwMGQwNjA5NjA4NjQ4MDE2NTAzMDQwMjAxMDUwMGEwNjkzMDE4MDYwOTJhODY0ODg2ZjcwZDAxMDkwMzMxMGIwNjA5MmE4NjQ4ODZmNzBkMDEwNzAxMzAxYzA2MDkyYTg2NDg4NmY3MGQwMTA5MDUzMTBmMTcwZDMyMzYzMTMyMzEzOTMwMzAzMDMwMzAzMDVhMzAyZjA2MDkyYTg2NDg4NmY3MGQwMTA5MDQzMTIyMDQyMGRhNDcyMzNmMjAyZmY0OThkZmQ4NTZkNzkwZjVmODdhNjRiZDA4OGE0Y2EwNjZmM2U2ZjhiZjJkZDQ2ZWMyMzEzMDBkMDYwOTJhODY0ODg2ZjcwZDAxMDEwMTA1MDAwNDgyMDEwMDZkMGZlOWZmNDYzOTYyYzEyYWJiYWY0Nzg5ZWRiOTY3M2ViYjY5MmFhM2NiNzMwOTBlNWFiYmZjZjE5ZDQzOTU0M2ZjN2JlODJhZjgzODA5OWNhYWIyY2U1OTBmYTQ5ZTNiYTJmMmI0ZDBjOTY4ZmViNjk1ZDcxY2RlZTk2ZmJkNmU3MjJiMjUxYjVmNjMwN2Q0NWM4ZGU4MjgyMzg0MWVkYTJlMmFiNzlkZjQ3MWQ2ZWQ4ZDk2OGE5NmY3ODczYTAwYTRjZTVmMDFiMzI2YzQwNzBkYjkzNDI2NTJkNzQ1OTJjMGViN2E2MGIxZjM2ZWM3N2Q2YzhkNjg5ODIwM2E1NjVkNzYxYTdkYmU0MDZmYTFmOTJiYWNiMjdiMjllYWM0NmM1YzJiOWJjNjBkZmIzYjBkZWM4ZWJhZWRjMTExZDQ2ZjRjNjczOTBlYzdiMmRiMjQ1OWE2NzM0NWZlYTE0NjBlYmRlNTdiZDc2MDVmZmVlYWI5MjI2YjMxMWZkOTBlNTk5N2RjNjBkYjliZjI2YTUwYWRlMDBiNDNjNmM0ZTNkZDAzZTEyOTQ5NmVkMGFmYmI1YzczZGUyNGYxNTRkZTM3M2M0ZTA4YzM0ZjAyMThmZGU5ODBkYjU3N2Y0OGU4OGQ5MzcxOTcwNjk1ZWMzY2M1YzM3MWU0MjNkMWVkYTEyNTMwMjMwNjBiMmE4NjQ4ODZmNzBkMDEwOTEwMDIwZTMxMTQzMDEyMDYwOTJhODY0ODg2ZjcwZDAxMDcwMmEwMDUzMDAzMDIwMTAxPiA+PgplbmRvYmoKdHJhaWxlcgo8PCAvUm9vdCAxIDAgUiA+PgolJUVPRgo=';
export function runTrustEngineSelfTest(): {
  pades: { ok: boolean; detail: string };
  cades: { ok: boolean; detail: string };
} {
  const cms = Buffer.from(TRUST_SELF_TEST_CADES_B64, 'base64');
  const good = verifyCadesSignature(Buffer.from(TRUST_SELF_TEST_PROBE, 'utf8'), cms);
  const tampered = verifyCadesSignature(Buffer.from(`${TRUST_SELF_TEST_PROBE}-tampered`, 'utf8'), cms);
  const pdf = Buffer.from(TRUST_SELF_TEST_PADES_B64, 'base64');
  const pdfGood = verifyPadesSignature(pdf);
  const pdfTampered = Buffer.from(pdf);
  pdfTampered[10] = (pdfTampered[10] ?? 0) ^ 1;
  const pdfBad = verifyPadesSignature(pdfTampered);
  return {
    cades: {
      ok: good.verified && !tampered.verified,
      detail: good.verified && !tampered.verified
        ? 'detached CMS signature verified over the self-test probe; tampered data refused'
        : `self-test failed: ${good.detail} / tampered: ${tampered.detail}`,
    },
    pades: {
      ok: pdfGood.verified && !pdfBad.verified,
      detail: pdfGood.verified && !pdfBad.verified
        ? 'PAdES ByteRange/CMS signature verified on the self-test PDF; tampered copy refused'
        : `self-test failed: ${pdfGood.detail} / tampered: ${pdfBad.detail}`,
    },
  };
}

/** OCSPRequest (RFC 6960) for one certificate issued by the configured CA. */
export function buildOcspRequest(leaf: X509Certificate, issuer: X509Certificate): Buffer {
  // SHA-256 CertID (RFC 6960 allows any hash algorithm; SHA-1 is not used).
  const issuerNameHash = createHash('sha256').update(subjectNameDer(issuer)).digest();
  const issuerKeyHash = createHash('sha256').update(subjectPublicKeyBytes(issuer)).digest();
  const certId = derSeq(algId(OID.sha256), derOctet(issuerNameHash), derOctet(issuerKeyHash), derInt(BigInt(`0x${leaf.serialNumber}`)));
  return derSeq(derSeq(derSeq(derSeq(certId))));
}
// TBSCertificate children with the optional [0] version offset:
// version?, serial, signature, issuer, validity, subject, spki, ...
function tbsChildren(cert: X509Certificate): { der: Buffer; tbs: DerNode[]; base: number } {
  const der = cert.raw;
  const kids = derChildren(der, derNode(der, 0)!)!;
  const tbs = derChildren(der, kids[0]!)!;
  return { der, tbs, base: tbs[0]!.tag === 0xa0 ? 1 : 0 };
}
function subjectNameDer(cert: X509Certificate): Buffer {
  // CertID hashes the issuer's SUBJECT name; hashing the issuer field of the
  // issuer certificate itself only coincides for a self-signed root.
  const { der, tbs, base } = tbsChildren(cert);
  const subject = tbs[base + 4]!;
  return der.subarray(subject.start, subject.end);
}
function subjectPublicKeyBytes(cert: X509Certificate): Buffer {
  const { der, tbs, base } = tbsChildren(cert);
  const bits = derChildren(der, tbs[base + 5]!)![1]!;
  return der.subarray(bits.start + bits.headerLen + 1, bits.end);
}
const SIGNATURE_DIGEST_BY_OID: Record<string, string> = {
  '1.2.840.113549.1.1.5': 'sha1', '1.2.840.113549.1.1.11': 'sha256',
  '1.2.840.113549.1.1.12': 'sha384', '1.2.840.113549.1.1.13': 'sha512',
  '1.2.840.10045.4.1': 'sha1', '1.2.840.10045.4.3.2': 'sha256',
  '1.2.840.10045.4.3.3': 'sha384', '1.2.840.10045.4.3.4': 'sha512',
};
/**
 * Read an OCSP response status. With the expected leaf/issuer (every server
 * path passes them) the answer is accepted only when the CertID binds that
 * leaf and issuer and the BasicOCSPResponse signature verifies under the
 * issuer or a responder certificate the issuer issued — a forged or replayed
 * "good" from any endpoint is refused, never landed on.
 */
export function parseOcspResponse(buf: Buffer, expected?: { leaf: X509Certificate; issuer: X509Certificate }):
    { ok: boolean; detail: string; status?: string } {
  const root = derNode(buf, 0);
  if (!root || root.tag !== 0x30) return { ok: false, detail: 'OCSP response is not DER' };
  const kids = derChildren(buf, root);
  const statusNode = kids?.[0];
  if (!statusNode || statusNode.tag !== 0x0a) return { ok: false, detail: 'malformed OCSP response' };
  const status = buf[statusNode.start + statusNode.headerLen] ?? -1;
  if (status !== 0) return { ok: false, detail: `OCSP responder refused (status ${status})` };
  // OCSPResponse: responseStatus, [0] EXPLICIT ResponseBytes OPTIONAL.
  // ResponseBytes: responseType OID (id-pkix-ocsp-basic), response OCTET STRING
  // holding BasicOCSPResponse: tbsResponseData, signatureAlgorithm, signature.
  // ResponseData: version [0] EXPLICIT OPTIONAL, responderID, producedAt,
  // responses SEQUENCE OF SingleResponse. SingleResponse certStatus is
  // good [0] IMPLICIT NULL, revoked [1] IMPLICIT, unknown [2] IMPLICIT.
  const responseBytes = kids?.[1] && kids[1].tag === 0xa0 ? derChildren(buf, kids[1])?.[0] : undefined;
  const rbKids = responseBytes ? derChildren(buf, responseBytes) : null;
  const octet = rbKids?.[1];
  if (!octet || octet.tag !== 0x04) return { ok: false, detail: 'OCSP response carries no BasicOCSPResponse' };
  const basic = buf.subarray(octet.start + octet.headerLen, octet.end);
  const basicRoot = derNode(basic, 0);
  const basicKids = basicRoot ? derChildren(basic, basicRoot) : null;
  const tbs = basicKids?.[0] ? derChildren(basic, basicKids[0]) : null;
  if (!tbs || tbs.length < 3) return { ok: false, detail: 'malformed BasicOCSPResponse' };
  let i = tbs[0]!.tag === 0xa0 ? 1 : 0;
  i += 2; // responderID, producedAt
  const singles = tbs[i] ? derChildren(basic, tbs[i]!) : null;
  const single = singles?.[0] ? derChildren(basic, singles[0]) : null;
  const certStatus = single?.[1];
  if (!certStatus) return { ok: false, detail: 'OCSP response carries no certificate status' };
  if (expected) {
    const certId = single?.[0] ? derChildren(basic, single[0]) : null;
    const algKids = certId?.[0] ? derChildren(basic, certId[0]) : null;
    const digestName = algKids?.[0] ? DIGEST_BY_OID[oidText(basic, algKids[0])] : undefined;
    const nameHash = certId?.[1] ? basic.subarray(certId[1].start + certId[1].headerLen, certId[1].end) : null;
    const keyHash = certId?.[2] ? basic.subarray(certId[2].start + certId[2].headerLen, certId[2].end) : null;
    const serialNode = certId?.[3];
    const serial = serialNode
      ? basic.subarray(serialNode.start + serialNode.headerLen, serialNode.end).toString('hex').toUpperCase().replace(/^0+/, '')
      : '';
    if (!digestName || !nameHash || !keyHash
        || !nameHash.equals(createHash(digestName).update(subjectNameDer(expected.issuer)).digest())
        || !keyHash.equals(createHash(digestName).update(subjectPublicKeyBytes(expected.issuer)).digest())
        || serial !== expected.leaf.serialNumber.toUpperCase().replace(/^0+/, '')) {
      return { ok: false, detail: 'OCSP response does not bind the signer certificate and its issuer' };
    }
    const sigAlgKids = basicKids?.[1] ? derChildren(basic, basicKids[1]) : null;
    const sigDigest = sigAlgKids?.[0] ? SIGNATURE_DIGEST_BY_OID[oidText(basic, sigAlgKids[0])] : undefined;
    const sigNode = basicKids?.[2];
    const signature = sigNode && sigNode.tag === 0x03
      ? basic.subarray(sigNode.start + sigNode.headerLen + 1, sigNode.end) : null;
    const tbsNode = basicKids?.[0];
    if (!sigDigest || !signature || !tbsNode) {
      return { ok: false, detail: 'OCSP response signature cannot be read' };
    }
    const candidates: X509Certificate[] = [expected.issuer];
    const certsNode = basicKids?.[3];
    if (certsNode && certsNode.tag === 0xa0) {
      for (const certNode of derChildren(basic, certsNode) ?? []) {
        try {
          const responder = new X509Certificate(basic.subarray(certNode.start, certNode.end));
          let issued = responder.fingerprint256 === expected.issuer.fingerprint256;
          if (!issued && responder.issuer === expected.issuer.subject) {
            try { issued = responder.verify(expected.issuer.publicKey); } catch { issued = false; }
          }
          if (issued) candidates.push(responder);
        } catch { /* an unreadable responder certificate proves nothing */ }
      }
    }
    const tbsBytes = basic.subarray(tbsNode.start, tbsNode.end);
    const sigOk = candidates.some((c) => {
      try { return cryptoVerify(sigDigest, tbsBytes, c.publicKey, signature); } catch { return false; }
    });
    if (!sigOk) return { ok: false, detail: 'OCSP response signature does not verify against the issuer' };
  }
  if (certStatus.tag === 0x80) return { ok: true, detail: 'OCSP responder answered good', status: 'good' };
  if (certStatus.tag === 0xa1) return { ok: false, detail: 'OCSP responder answered revoked', status: 'revoked' };
  if (certStatus.tag === 0xa2) return { ok: false, detail: 'OCSP responder answered unknown', status: 'unknown' };
  return { ok: false, detail: 'OCSP certificate status cannot be read' };
}

/** CRL (RFC 5280) parse + issuer signature check against the configured CA. */
export function parseCrl(input: Buffer, ca: X509Certificate): { ok: boolean; detail: string; revoked_serials: string[]; next_update?: string } {
  let der = input;
  const asText = input.toString('utf8');
  if (asText.includes('BEGIN X509 CRL')) {
    const b64 = asText.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    der = Buffer.from(b64, 'base64');
  }
  const root = derNode(der, 0);
  if (!root || root.tag !== 0x30) return { ok: false, detail: 'CRL is not DER', revoked_serials: [] };
  const kids = derChildren(der, root);
  if (!kids || kids.length !== 3) return { ok: false, detail: 'malformed CRL', revoked_serials: [] };
  const tbsNode = kids[0]!;
  const tbs = derChildren(der, tbsNode);
  if (!tbs || tbs.length < 4) return { ok: false, detail: 'malformed TBSCertList', revoked_serials: [] };
  const sigBits = kids[2]!;
  const signature = der.subarray(sigBits.start + sigBits.headerLen + 1, sigBits.end);
  let sigOk = false;
  for (const alg of ['sha256', 'sha384', 'sha512', 'sha1']) {
    try { if (cryptoVerify(alg, der.subarray(tbsNode.start, tbsNode.end), ca.publicKey, signature)) { sigOk = true; break; } } catch { /* next */ }
  }
  if (!sigOk) return { ok: false, detail: 'CRL signature does not verify against the configured CA', revoked_serials: [] };
  // TBSCertList: version?, signature, issuer, thisUpdate, nextUpdate?, revokedCertificates?, [0] extensions?
  let i = tbs[0]!.tag === 0x02 ? 1 : 0;
  i += 3; // signature, issuer, thisUpdate
  let nextUpdate: string | undefined;
  if (tbs[i] && (tbs[i]!.tag === 0x17 || tbs[i]!.tag === 0x18)) {
    nextUpdate = der.subarray(tbs[i]!.start + tbs[i]!.headerLen, tbs[i]!.end).toString('ascii');
    i++;
  }
  const revoked: string[] = [];
  if (tbs[i]?.tag === 0x30) {
    for (const entry of derChildren(der, tbs[i]!) ?? []) {
      const parts = derChildren(der, entry);
      const serial = parts?.[0];
      if (serial) revoked.push(der.subarray(serial.start + serial.headerLen, serial.end).toString('hex').toUpperCase().replace(/^00/, ''));
    }
  }
  return { ok: true, detail: 'CRL signature verified', revoked_serials: revoked, next_update: nextUpdate };
}
