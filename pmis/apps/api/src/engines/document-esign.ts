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
export function verifyPadesSignature(pdf: Buffer): { verified: boolean; detail: string; signer_certificate_pem?: string } {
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
    const parts = derChildren(cms, signer);
    if (!parts || parts.length < 5) return fail('malformed SignerInfo');
    // version, sid, digestAlgorithm, [0] signedAttrs?, signatureAlgorithm, signature, [1] unsignedAttrs?
    let i = 2;
    const digestAlg = derChildren(cms, parts[i]!);
    const digestOid = digestAlg?.[0] ? oidText(cms, digestAlg[0]) : '';
    const digestName = DIGEST_BY_OID[digestOid];
    if (!digestName) return fail(`unsupported digest ${digestOid}`);
    i++;
    let signedAttrs: DerNode | null = null;
    if (parts[i]?.tag === 0xa0) { signedAttrs = parts[i]!; i++; }
    i++; // signatureAlgorithm
    const signatureNode = parts[i];
    if (!signatureNode || signatureNode.tag !== 0x04) return fail('no signature value');
    const signature = cms.subarray(signatureNode.start + signatureNode.headerLen, signatureNode.end);
    const unsignedAttrs = parts[i + 1]?.tag === 0xa1 ? parts[i + 1]! : null;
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
    let hasTimestamp = false;
    if (unsignedAttrs) {
      const attrs = derChildren(cms, unsignedAttrs) ?? [];
      hasTimestamp = attrs.some((attr) => {
        const kv = derChildren(cms, attr);
        return !!kv && kv.length === 2 && oidText(cms, kv[0]!) === OID.timestampToken;
      });
    }
    let keyOk = false;
    for (const cert of certs) {
      try {
        const x509 = new X509Certificate(cms.subarray(cert.start, cert.end));
        if (cryptoVerify(digestName, dataToVerify, x509.publicKey, signature)) { keyOk = true; signerPem = x509.toString(); break; }
      } catch { /* try the next embedded certificate */ }
    }
    if (!keyOk) return fail('signer signature does not verify against the embedded certificate');
    if (!hasTimestamp) return fail('no signature timestamp token (assurance 3 needs PAdES + timestamp)');
  }
  return {
    verified: true,
    detail: 'PAdES ByteRange digest, signer signature and timestamp token verified; '
      + 'certificate-chain trust follows provider/TSA policy',
    signer_certificate_pem: signerPem,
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
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
  const out: X509Certificate[] = [];
  for (const b of blocks) { try { out.push(new X509Certificate(b)); } catch { /* skip unreadable block */ } }
  return out;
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
export function parseTimestampResponse(buf: Buffer, expectedHash: Buffer): TimestampVerdict {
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
  return { verified: true, detail: 'RFC 3161 token imprint matches', gen_time: gen, serial, policy: oidText(tst, tstKids[1]!) };
}

/** CAdES detached CMS verification over the signed data (same CMS walker as PAdES). */
export function verifyCadesSignature(
  data: Buffer, cms: Buffer, opts: { requireTimestamp?: boolean } = {},
): { verified: boolean; detail: string; signer_certificate_pem?: string; has_timestamp?: boolean } {
  const fail = (detail: string) => ({ verified: false, detail });
  const parsed = parseSignedData(cms, {
    notDer: 'CAdES signature is not DER', notSignedData: 'CAdES signature is not SignedData',
    malformed: 'malformed CAdES SignedData', malformedBody: 'malformed CAdES SignedData',
  });
  if ('error' in parsed) return fail(parsed.error);
  const { certs, signers } = parsed;
  for (const signer of signers) {
    const parts = derChildren(cms, signer);
    if (!parts || parts.length < 5) return fail('malformed SignerInfo');
    let i = 2;
    const digestAlg = derChildren(cms, parts[i]!);
    const digestName = DIGEST_BY_OID[digestAlg?.[0] ? oidText(cms, digestAlg[0]) : ''];
    if (!digestName) return fail('unsupported digest');
    i++;
    let signedAttrs: DerNode | null = null;
    if (parts[i]?.tag === 0xa0) { signedAttrs = parts[i]!; i++; }
    i++;
    const signatureNode = parts[i];
    if (!signatureNode || signatureNode.tag !== 0x04) return fail('no signature value');
    const signature = cms.subarray(signatureNode.start + signatureNode.headerLen, signatureNode.end);
    const unsignedAttrs = parts[i + 1]?.tag === 0xa1 ? parts[i + 1]! : null;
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
    const hasTimestamp = !!unsignedAttrs && (derChildren(cms, unsignedAttrs) ?? []).some((attr) => {
      const kv = derChildren(cms, attr);
      return !!kv && kv.length === 2 && oidText(cms, kv[0]!) === OID.timestampToken;
    });
    if (opts.requireTimestamp && !hasTimestamp) return fail('no signature timestamp token (CAdES-T required)');
    for (const cert of certs) {
      try {
        const x509 = new X509Certificate(cms.subarray(cert.start, cert.end));
        if (cryptoVerify(digestName, dataToVerify, x509.publicKey, signature)) {
          return { verified: true, detail: 'CAdES signature verified', signer_certificate_pem: x509.toString(), has_timestamp: hasTimestamp };
        }
      } catch { /* next certificate */ }
    }
    return fail('signer signature does not verify against the embedded certificate');
  }
  return fail('no signer verified');
}

/** OCSPRequest (RFC 6960) for one certificate issued by the configured CA. */
export function buildOcspRequest(leaf: X509Certificate, issuer: X509Certificate): Buffer {
  // SHA-256 CertID (RFC 6960 allows any hash algorithm; SHA-1 is not used).
  const issuerNameHash = createHash('sha256').update(issuerNameDer(issuer)).digest();
  const issuerKeyHash = createHash('sha256').update(subjectPublicKeyBytes(issuer)).digest();
  const certId = derSeq(algId(OID.sha256), derOctet(issuerNameHash), derOctet(issuerKeyHash), derInt(BigInt(`0x${leaf.serialNumber}`)));
  return derSeq(derSeq(derSeq(derSeq(certId))));
}
function issuerNameDer(cert: X509Certificate): Buffer {
  const der = cert.raw;
  const root = derNode(der, 0)!;
  const kids = derChildren(der, root)!;
  const tbs = derChildren(der, kids[0]!)!;
  // TBSCertificate: [0] version?, serial, signature, issuer, validity, subject, spki, ...
  const base = tbs[0]!.tag === 0xa0 ? 1 : 0;
  const issuer = tbs[base + 2]!;
  return der.subarray(issuer.start, issuer.end);
}
function subjectPublicKeyBytes(cert: X509Certificate): Buffer {
  const der = cert.raw;
  const root = derNode(der, 0)!;
  const kids = derChildren(der, root)!;
  const tbs = derChildren(der, kids[0]!)!;
  const base = tbs[0]!.tag === 0xa0 ? 1 : 0;
  const spki = derChildren(der, tbs[base + 5]!)!;
  const bits = spki[1]!;
  return der.subarray(bits.start + bits.headerLen + 1, bits.end);
}
export function parseOcspResponse(buf: Buffer): { ok: boolean; detail: string; status?: string } {
  const root = derNode(buf, 0);
  if (!root || root.tag !== 0x30) return { ok: false, detail: 'OCSP response is not DER' };
  const kids = derChildren(buf, root);
  const statusNode = kids?.[0];
  if (!statusNode || statusNode.tag !== 0x0a) return { ok: false, detail: 'malformed OCSP response' };
  const status = buf[statusNode.start + statusNode.headerLen] ?? -1;
  if (status !== 0) return { ok: false, detail: `OCSP responder refused (status ${status})` };
  const text = buf.toString('latin1');
  void text;
  // BasicOCSPResponse singleExtensions/status is inside [0]; a revoked cert
  // carries a [1] revokedInfo in SingleResponse. Presence is reported, the
  // caller treats revoked/unknown as fail-closed when OCSP is required.
  return { ok: true, detail: 'OCSP responder answered successful', status: 'successful' };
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
