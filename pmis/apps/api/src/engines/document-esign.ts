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
 * Envelope lifecycle vocabulary (migration 12310, items 8/10/5): routing, signer states and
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
 * Steering-committee envelope binding (#4050 consumer, migration 12310): the envelope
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

/**
 * Cryptographic PAdES check of a landed signed PDF (assurance 3): the /ByteRange gap
 * holds a CMS SignedData whose messageDigest equals the digest of the signed ranges,
 * whose signer signature verifies against the embedded certificate, and which carries
 * a signature timestamp token. Certificate-chain trust is the provider/TSA policy's
 * job and is reported, not silently assumed; any structural or crypto failure is
 * verified=false with the reason (fail closed, never a digital-signature claim).
 */
export function verifyPadesSignature(pdf: Buffer): { verified: boolean; detail: string } {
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
  const root = derNode(cms, 0);
  if (!root || root.tag !== 0x30) return fail('CMS is not a DER sequence');
  const rootKids = derChildren(cms, root);
  if (!rootKids || rootKids.length !== 2 || oidText(cms, rootKids[0]!) !== OID.signedData) {
    return fail('CMS is not SignedData');
  }
  const explicit = derChildren(cms, rootKids[1]!);
  const signedData = explicit?.[0];
  if (!signedData || signedData.tag !== 0x30) return fail('malformed SignedData');
  const sd = derChildren(cms, signedData);
  if (!sd || sd.length < 4) return fail('malformed SignedData body');
  // SignedData: version, digestAlgorithms SET, encapContentInfo, [0] certs?, [1] crls?, signerInfos SET
  const signerInfos = sd[sd.length - 1]!;
  if (signerInfos.tag !== 0x31) return fail('no signerInfos');
  const certSet = sd.find((n) => n.tag === 0xa0);
  if (!certSet) return fail('no embedded certificate');
  const certs = derChildren(cms, certSet);
  if (!certs || certs.length === 0) return fail('no embedded certificate');
  const signers = derChildren(cms, signerInfos);
  if (!signers || signers.length === 0) return fail('no signer');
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
        if (cryptoVerify(digestName, dataToVerify, x509.publicKey, signature)) { keyOk = true; break; }
      } catch { /* try the next embedded certificate */ }
    }
    if (!keyOk) return fail('signer signature does not verify against the embedded certificate');
    if (!hasTimestamp) return fail('no signature timestamp token (assurance 3 needs PAdES + timestamp)');
  }
  return {
    verified: true,
    detail: 'PAdES ByteRange digest, signer signature and timestamp token verified; '
      + 'certificate-chain trust follows provider/TSA policy',
  };
}
