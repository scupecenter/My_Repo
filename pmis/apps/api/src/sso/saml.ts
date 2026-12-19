import { createHash, createVerify, randomBytes } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';

/**
 * SAML 2.0 sign-in (migration 9632): the small XML layer the ACS needs. No new dependency: the API has no XML
 * library, so this file is a purpose-built parser plus Exclusive XML Canonicalization 1.0
 * (http://www.w3.org/2001/10/xml-exc-c14n#) for exactly the shapes a SAML Response carries. It is deliberately
 * narrow: no DTD (XXE is refused outright), no custom entities, no comments (they are dropped, as exc-c14n
 * without comments requires). Anything outside that shape is rejected, never guessed at. A signature is always
 * required; by default the Assertion itself must be signed (saml_require_signed_assertions).
 */

export class SamlError extends Error {
  constructor(public readonly code: string, detail: string) {
    super(detail);
    this.name = 'SamlError';
  }
}

function fail(code: string, detail: string): never {
  throw new SamlError(code, detail);
}

export interface XmlAttr {
  name: string;
  prefix: string;
  local: string;
  value: string;
  /** A namespace declaration (xmlns or xmlns:prefix): rendered by canonicalization, never as an attribute. */
  isNsDecl: boolean;
}

export interface XmlElement {
  name: string;
  prefix: string;
  local: string;
  /** Namespace prefix → URI in scope at this element, including its own declarations ('' = default). */
  namespaces: Record<string, string>;
  attrs: XmlAttr[];
  /** Ordered content: text runs and child elements, in document order. */
  nodes: Array<string | XmlElement>;
}

export function children(el: XmlElement): XmlElement[] {
  return el.nodes.filter((n): n is XmlElement => typeof n !== 'string');
}

export function child(el: XmlElement, nsUri: string, local: string): XmlElement | undefined {
  return children(el).find((c) => c.local === local && (c.namespaces[c.prefix] ?? '') === nsUri);
}

export function childAll(el: XmlElement, nsUri: string, local: string): XmlElement[] {
  return children(el).filter((c) => c.local === local && (c.namespaces[c.prefix] ?? '') === nsUri);
}

/** The direct text of an element (concatenated text runs, whitespace kept as-is). */
export function textOf(el: XmlElement): string {
  return el.nodes.filter((n): n is string => typeof n === 'string').join('');
}

export function attr(el: XmlElement, local: string, prefix = ''): string | undefined {
  return el.attrs.find((a) => a.local === local && a.prefix === prefix && !a.isNsDecl)?.value;
}

const SAML_NS = 'urn:oasis:names:tc:SAML:2.0:assertion';
const SAMLP_NS = 'urn:oasis:names:tc:SAML:2.0:protocol';
const DS_NS = 'http://www.w3.org/2000/09/xmldsig#';
const EXC_C14N = 'http://www.w3.org/2001/10/xml-exc-c14n#';
const RSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
const SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256';
const STATUS_SUCCESS = 'urn:oasis:names:tc:SAML:2.0:status:Success';

function decodeEntities(s: string, what: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, body: string) => {
    switch (body) {
      case 'amp': return '&';
      case 'lt': return '<';
      case 'gt': return '>';
      case 'quot': return '"';
      case 'apos': return "'";
      default: {
        const n = body.startsWith('#x') ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
        if (!Number.isFinite(n) || n < 0 || n > 0x10ffff) fail('invalid_xml', `Bad character reference in ${what}.`);
        return String.fromCodePoint(n);
      }
    }
  });
}

function checkNoEntity(s: string, what: string): void {
  // Every '&' must start one of the five named or a numeric entity; one valid entity does not excuse the rest.
  if (/&(?!(?:#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);)/.test(s)) fail('invalid_xml', `Unknown entity in ${what}.`);
}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;

/**
 * A strict, small XML parser. Accepts: prolog, elements, attributes (single or double quotes), text, CDATA,
 * comments (dropped). Refuses: DOCTYPE (no DTD, no entities), processing instructions other than the prolog,
 * mismatched or duplicate tags, duplicate attributes, unknown entities, trailing content after the root.
 */
export function parseXml(input: string): XmlElement {
  // XML line-ending normalization (spec §2.11): CRLF and CR become LF before anything else, so the canonical form
  // of a document with Windows line endings is the same as the IdP's.
  const src0 = input.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const src = src0;
  let i = 0;
  const len = src.length;
  const err = (detail: string): never => fail('invalid_xml', detail);

  function skipMisc(): void {
    for (;;) {
      while (i < len && /\s/.test(src[i]!)) i++;
      if (src.startsWith('<?', i)) {
        const end = src.indexOf('?>', i + 2);
        if (end < 0) err('Unclosed processing instruction.');
        i = end + 2;
      } else if (src.startsWith('<!--', i)) {
        const end = src.indexOf('-->', i + 4);
        if (end < 0) err('Unclosed comment.');
        i = end + 3;
      } else break;
    }
  }

  function parseName(): string {
    const m = /^[A-Za-z_][A-Za-z0-9_.:-]*/.exec(src.slice(i));
    if (!m) return err(`Expected a name at offset ${i}.`);
    i += m[0].length;
    return m[0];
  }

  function splitName(name: string): { prefix: string; local: string } {
    const c = name.indexOf(':');
    if (c < 0) return { prefix: '', local: name };
    return { prefix: name.slice(0, c), local: name.slice(c + 1) };
  }

  function parseElement(parentNs: Record<string, string>): XmlElement {
    // src[i] === '<'
    i++;
    const rawName = parseName();
    if (!NAME_RE.test(rawName)) err(`Bad element name ${rawName}.`);
    const { prefix, local } = splitName(rawName);
    if (prefix === 'xmlns' || local === 'xmlns') err('An element name must not use the xmlns prefix.');
    const nsMap = new Map<string, string>(Object.entries(parentNs));
    const ns = (): Record<string, string> => Object.fromEntries(nsMap);
    const attrs: XmlAttr[] = [];
    const seen = new Set<string>();
    for (;;) {
      while (i < len && /\s/.test(src[i]!)) i++;
      if (src.startsWith('/>', i)) {
        i += 2;
        return { name: rawName, prefix, local, namespaces: ns(), attrs, nodes: [] };
      }
      if (src[i] === '>') {
        i++;
        break;
      }
      if (i >= len) err(`Unclosed tag ${rawName}.`);
      const aName = parseName();
      if (seen.has(aName)) err(`Duplicate attribute ${aName}.`);
      seen.add(aName);
      while (i < len && /\s/.test(src[i]!)) i++;
      if (src[i] !== '=') err(`Expected = after attribute ${aName}.`);
      i++;
      while (i < len && /\s/.test(src[i]!)) i++;
      const q = src[i];
      if (q !== '"' && q !== "'") return err(`Expected a quoted value for ${aName}.`);
      i++;
      const end = src.indexOf(q, i);
      if (end < 0) err(`Unclosed value for ${aName}.`);
      let value = src.slice(i, end);
      i = end + 1;
      checkNoEntity(value, `attribute ${aName}`);
      value = decodeEntities(value, `attribute ${aName}`);
      const a = splitName(aName);
      const isNsDecl = aName === 'xmlns' || a.prefix === 'xmlns';
      if (isNsDecl) {
        const p = aName === 'xmlns' ? '' : a.local;
        if (p === 'xml' || p === 'xmlns' || p === '__proto__' || p === 'constructor' || p === 'prototype') err('A namespace declaration must not redefine xml or xmlns.');
        nsMap.set(p, value);
      } else if (a.prefix === 'xmlns') {
        err('Bad attribute name.');
      }
      attrs.push({ name: aName, prefix: a.prefix, local: a.local, value, isNsDecl });
    }
    const nodes: Array<string | XmlElement> = [];
    for (;;) {
      if (i >= len) err(`Unclosed element ${rawName}.`);
      if (src.startsWith(`</`, i)) {
        i += 2;
        const close = parseName();
        if (close !== rawName) err(`Mismatched close tag: ${close} for ${rawName}.`);
        while (i < len && /\s/.test(src[i]!)) i++;
        if (src[i] !== '>') err(`Bad close tag for ${rawName}.`);
        i++;
        return { name: rawName, prefix, local, namespaces: ns(), attrs, nodes };
      }
      if (src.startsWith('<!--', i)) {
        const end = src.indexOf('-->', i + 4);
        if (end < 0) err('Unclosed comment.');
        i = end + 3;
        continue;
      }
      if (src.startsWith('<![CDATA[', i)) {
        const end = src.indexOf(']]>', i + 9);
        if (end < 0) err('Unclosed CDATA section.');
        nodes.push(src.slice(i + 9, end));
        i = end + 3;
        continue;
      }
      if (src.startsWith('<?', i)) err('A processing instruction is not allowed inside an element.');
      if (src.startsWith('<!', i)) err('A DOCTYPE or declaration is not allowed.');
      if (src[i] === '<') {
        nodes.push(parseElement(ns));
        continue;
      }
      const next = src.indexOf('<', i);
      const text = src.slice(i, next < 0 ? len : next);
      checkNoEntity(text, `element ${rawName}`);
      nodes.push(decodeEntities(text, `element ${rawName}`));
      i = next < 0 ? len : next;
    }
  }

  skipMisc();
  if (src.startsWith('<!', i)) err('A DOCTYPE is not allowed.');
  if (src[i] !== '<' || src.startsWith('</', i)) err('The document has no root element.');
  const root = parseElement({});
  skipMisc();
  if (i !== len) err('Content after the root element.');
  return root;
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/\t/g, '&#x9;').replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;');
}

function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
}

/**
 * Exclusive Canonicalization 1.0 without comments, for one element subtree. `inclusive` holds the prefixes of the
 * InclusiveNamespaces list (rendered at the apex even when not visibly utilized). `rendered` is the prefix → URI map
 * already output by the ancestors, so a namespace is never declared twice with the same value.
 */
export function canonicalizeExclusive(el: XmlElement, inclusive: string[] = [], rendered: Record<string, string> = {}, apex = true): string {
  const ns = el.namespaces;
  // The namespaces this element visibly utilizes: its own prefix, the prefix of each attribute, and the default
  // namespace when the element itself is unprefixed. The xml prefix is never declared. A default namespace is
  // rendered only when one is in scope, or when an ancestor rendered one that this element must undo (xmlns="").
  const utilized = new Map<string, string>();
  const use = (p: string): void => {
    if (p === 'xml') return;
    if (p === '') {
      if (ns[''] !== undefined) utilized.set('', ns['']);
      else if (rendered[''] !== undefined && rendered[''] !== '') utilized.set('', '');
      return;
    }
    if (ns[p] !== undefined) utilized.set(p, ns[p]);
  };
  use(el.prefix);
  for (const a of el.attrs) {
    if (a.isNsDecl) continue;
    if (a.prefix !== '' && a.prefix !== 'xml') use(a.prefix);
  }
  // The apex also renders the inclusive namespaces.
  if (apex) {
    for (const p of inclusive) if (ns[p] !== undefined) utilized.set(p, ns[p]);
  }
  // Render the namespace declarations this element owes: utilized (or inclusive) namespaces whose value differs
  // from what the ancestors already rendered. Default namespace first, then by prefix.
  const toRender: Array<{ prefix: string; uri: string }> = [];
  for (const [p, uri] of utilized) {
    if (rendered[p] !== uri) toRender.push({ prefix: p, uri });
  }
  toRender.sort((a, b) => (a.prefix === '' ? -1 : b.prefix === '' ? 1 : a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0));
  const nextRendered = { ...rendered };
  for (const r of toRender) nextRendered[r.prefix] = r.uri;
  // Attributes: namespace declarations are not attributes; the rest sort by namespace URI (no namespace first),
  // then by local name. Attribute values are escaped; the xml prefix keeps its name.
  const regular = el.attrs.filter((a) => !a.isNsDecl);
  const attrNs = (a: XmlAttr): string => (a.prefix === '' ? '' : a.prefix === 'xml' ? 'http://www.w3.org/XML/1998/namespace' : (ns[a.prefix] ?? ''));
  const sorted = [...regular].sort((a, b) => {
    const ua = attrNs(a);
    const ub = attrNs(b);
    if (ua !== ub) return ua < ub ? -1 : 1;
    if (a.local !== b.local) return a.local < b.local ? -1 : 1;
    return 0;
  });
  let out = `<${el.name}`;
  for (const r of toRender) out += r.prefix === '' ? ` xmlns="${escapeAttr(r.uri)}"` : ` xmlns:${r.prefix}="${escapeAttr(r.uri)}"`;
  for (const a of sorted) out += ` ${a.name}="${escapeAttr(a.value)}"`;
  out += '>';
  for (const n of el.nodes) {
    if (typeof n === 'string') out += escapeText(n);
    else out += canonicalizeExclusive(n, [], nextRendered, false);
  }
  out += `</${el.name}>`;
  return out;
}

/** The inclusive prefixes of an exc-c14n Transform, if the element carries one. */
function inclusiveOf(transform: XmlElement): string[] {
  const inc = child(transform, EXC_C14N, 'InclusiveNamespaces');
  if (!inc) return [];
  const list = attr(inc, 'PrefixList') ?? '';
  return list.split(/\s+/).filter((x) => x !== '' && x !== '#default');
}

/** Remove the Signature child of the signed element (the enveloped-signature transform). Exported for the tests, which sign their fixtures the same way. */
export function withoutSignature(el: XmlElement): XmlElement {
  return {
    ...el,
    nodes: el.nodes.filter((n) => typeof n === 'string' || !(n.local === 'Signature' && (n.namespaces[n.prefix] ?? '') === DS_NS)),
  };
}

function verifySignature(sig: XmlElement, docs: Map<string, XmlElement>, certPem: string, certB64: string, allowedTargets: XmlElement[]): void {
  const signedInfo = child(sig, DS_NS, 'SignedInfo');
  if (!signedInfo) fail('bad_signature', 'The Signature has no SignedInfo.');
  const canonMethod = child(signedInfo, DS_NS, 'CanonicalizationMethod');
  if (!canonMethod || attr(canonMethod, 'Algorithm') !== EXC_C14N) fail('bad_signature', 'Only Exclusive Canonicalization is supported.');
  const inclusive = inclusiveOf(canonMethod);
  const sigMethod = child(signedInfo, DS_NS, 'SignatureMethod');
  if (!sigMethod || attr(sigMethod, 'Algorithm') !== RSA_SHA256) fail('bad_signature', 'Only RSA-SHA256 signatures are supported.');
  const refs = childAll(signedInfo, DS_NS, 'Reference');
  if (refs.length !== 1) fail('bad_signature', 'Exactly one Reference is supported.');
  const ref = refs[0]!;
  const uri = attr(ref, 'URI') ?? '';
  if (!uri.startsWith('#') || uri.length < 2) fail('bad_signature', 'The Reference URI must point at an element id.');
  const target = docs.get(uri.slice(1));
  if (!target) fail('bad_signature', 'The Reference URI points at nothing in the document.');
  // Signature wrapping defence: a signature only counts when it covers the Response itself or the one Assertion that is read below (same node, not just the same id).
  if (!allowedTargets.includes(target)) fail('bad_signature', 'The signature does not cover the Response or the Assertion that is used.');
  const digestMethod = child(ref, DS_NS, 'DigestMethod');
  if (!digestMethod || attr(digestMethod, 'Algorithm') !== SHA256) fail('bad_signature', 'Only SHA-256 digests are supported.');
  const digestValueEl = child(ref, DS_NS, 'DigestValue');
  if (!digestValueEl) fail('bad_signature', 'The Reference has no DigestValue.');
  const digestValue = textOf(digestValueEl).trim();
  const transformsEl = child(ref, DS_NS, 'Transforms');
  const transforms = transformsEl ? childAll(transformsEl, DS_NS, 'Transform') : [];
  let digestEl = target;
  let digestInclusive: string[] = [];
  for (const t of transforms) {
    const alg = attr(t, 'Algorithm') ?? '';
    if (alg === 'http://www.w3.org/2000/09/xmldsig#enveloped-signature') digestEl = withoutSignature(digestEl);
    else if (alg === EXC_C14N) digestInclusive = inclusiveOf(t);
    else fail('bad_signature', `Unsupported transform ${alg}.`);
  }
  const canon = canonicalizeExclusive(digestEl, digestInclusive);
  const digest = createHash('sha256').update(canon, 'utf8').digest('base64');
  if (digest !== digestValue) fail('bad_signature', 'The digest does not match the referenced element.');
  const keyInfo = child(sig, DS_NS, 'KeyInfo');
  const x509 = keyInfo ? child(keyInfo, DS_NS, 'X509Data') : undefined;
  const certEl = x509 ? child(x509, DS_NS, 'X509Certificate') : undefined;
  const presented = certEl ? textOf(certEl).replace(/\s+/g, '') : '';
  if (!presented || presented !== certB64) fail('bad_signature', 'The certificate in the Response is not the configured IdP certificate.');
  const sigValueEl = child(sig, DS_NS, 'SignatureValue');
  const sigValue = sigValueEl ? textOf(sigValueEl).replace(/\s+/g, '') : '';
  if (!sigValue) fail('bad_signature', 'The Signature has no SignatureValue.');
  const signedCanon = canonicalizeExclusive(signedInfo, inclusive);
  let ok = false;
  try {
    ok = createVerify('RSA-SHA256').update(signedCanon, 'utf8').verify(certPem, Buffer.from(sigValue, 'base64'));
  } catch {
    fail('bad_signature', 'The signature does not verify.');
  }
  if (!ok) fail('bad_signature', 'The signature does not verify.');
}

export interface SamlAssertion {
  responseId: string;
  assertionId: string;
  nameId: string;
  nameIdFormat: string;
  /** Attribute Name → first value. The service picks by the IdP's configured attribute names. */
  attributes: Record<string, string>;
  /** Attribute Name → every value (group attributes carry many). */
  attributesAll: Record<string, string[]>;
  notOnOrAfter: Date;
  /** The ID of the AuthnRequest this Response answers (Response InResponseTo). The caller proves it is one this service issued. */
  inResponseTo: string;
}

export interface SamlVerifyInput {
  xml: string;
  expectedIssuer: string;
  expectedAudience: string;
  acsUrl: string;
  certificatePem: string;
  now?: Date;
  /** Default true: the Assertion itself must carry a valid signature. False still requires a signed Response. */
  requireSignedAssertion?: boolean;
  /** Allowed clock skew in milliseconds (default 5 minutes). */
  clockSkewMs?: number;
}

const DEFAULT_SKEW_MS = 300_000;

function parseInstant(s: string | undefined, what: string): Date {
  if (!s) fail('bad_conditions', `Missing ${what}.`);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) fail('bad_conditions', `${what} is not a date.`);
  return d;
}

/**
 * Verifies a SAML Response end to end: structure, Status, Issuer, every Signature (digest + RSA-SHA256 against the
 * configured IdP certificate), Conditions (time window, Audience), the bearer SubjectConfirmation, and the attributes.
 * Throws SamlError on the first failure; the caller maps every code to the same generic 401.
 */
export function verifySamlResponse(input: SamlVerifyInput): SamlAssertion {
  const now = input.now ?? new Date();
  const SKEW_MS = input.clockSkewMs ?? DEFAULT_SKEW_MS;
  const root = parseXml(input.xml);
  if (root.local !== 'Response' || (root.namespaces[root.prefix] ?? '') !== SAMLP_NS) fail('invalid_xml', 'The root element is not a SAML Response.');
  if (attr(root, 'Version') !== '2.0') fail('invalid_xml', 'Only SAML 2.0 is supported.');
  const responseId = attr(root, 'ID') ?? '';
  if (!responseId) fail('invalid_xml', 'The Response has no ID.');
  // Only a Response to a request this service sent is accepted (no unsolicited, IdP-initiated Response): the ID must come back in InResponseTo.
  const inResponseTo = attr(root, 'InResponseTo') ?? '';
  if (!inResponseTo) fail('bad_conditions', 'The Response is not an answer to a request (no InResponseTo).');
  const issueInstant = parseInstant(attr(root, 'IssueInstant'), 'IssueInstant');
  if (Math.abs(now.getTime() - issueInstant.getTime()) > 24 * 3600_000) fail('bad_conditions', 'The Response IssueInstant is too far from now.');
  const status = child(root, SAMLP_NS, 'Status');
  const statusCode = status ? child(status, SAMLP_NS, 'StatusCode') : undefined;
  if (!statusCode || attr(statusCode, 'Value') !== STATUS_SUCCESS) fail('bad_status', 'The IdP did not return Success.');
  const issuer = child(root, SAML_NS, 'Issuer');
  if (!issuer || textOf(issuer).trim() !== input.expectedIssuer) fail('bad_issuer', 'The Response Issuer is not the configured identity provider.');
  // Index every element with an ID, for the Reference URIs.
  const docs = new Map<string, XmlElement>();
  const index = (el: XmlElement): void => {
    const id = attr(el, 'ID');
    if (id) {
      if (docs.has(id)) fail('invalid_xml', 'An ID is used by more than one element.');
      docs.set(id, el);
    }
    for (const c of children(el)) index(c);
  };
  index(root);
  const sigs = childAll(root, DS_NS, 'Signature');
  const certB64 = input.certificatePem
    .replace('-----BEGIN CERTIFICATE-----', '')
    .replace('-----END CERTIFICATE-----', '')
    .replace(/\s+/g, '');
  if (!certB64) fail('bad_signature', 'The identity provider has no certificate.');
  const assertions = childAll(root, SAML_NS, 'Assertion');
  if (assertions.length !== 1) fail('invalid_xml', 'Exactly one Assertion is supported.');
  const assertion = assertions[0]!;
  const allowedTargets = [root, assertion];
  const destination = attr(root, 'Destination');
  if (!destination || destination !== input.acsUrl) fail('bad_conditions', 'The Response Destination is not this ACS.');
  const assertionSigs = childAll(assertion, DS_NS, 'Signature');
  for (const s of [...sigs, ...assertionSigs]) verifySignature(s, docs, input.certificatePem, certB64, allowedTargets);
  if (sigs.length + assertionSigs.length === 0) fail('bad_signature', 'The Response carries no signature.');
  if (input.requireSignedAssertion !== false && assertionSigs.length === 0) {
    fail('bad_signature', 'The Assertion itself is not signed (signed assertions are required).');
  }
  const assertionId = attr(assertion, 'ID') ?? '';
  if (!assertionId) fail('invalid_xml', 'The Assertion has no ID.');
  const aIssuer = child(assertion, SAML_NS, 'Issuer');
  if (!aIssuer || textOf(aIssuer).trim() !== input.expectedIssuer) fail('bad_issuer', 'The Assertion Issuer is not the configured identity provider.');
  const conditions = child(assertion, SAML_NS, 'Conditions');
  if (!conditions) fail('bad_conditions', 'The Assertion has no Conditions.');
  const notBeforeRaw = attr(conditions, 'NotBefore');
  if (notBeforeRaw !== undefined) {
    const notBefore = parseInstant(notBeforeRaw, 'NotBefore');
    if (now.getTime() < notBefore.getTime() - SKEW_MS) fail('bad_conditions', 'The Assertion is not yet valid.');
  }
  const notOnOrAfter = parseInstant(attr(conditions, 'NotOnOrAfter'), 'NotOnOrAfter');
  if (now.getTime() >= notOnOrAfter.getTime() + SKEW_MS) fail('bad_conditions', 'The Assertion has expired.');
  const audienceRestrictions = childAll(conditions, SAML_NS, 'AudienceRestriction');
  const audiences = audienceRestrictions.flatMap((r) => childAll(r, SAML_NS, 'Audience').map((a) => textOf(a).trim()));
  if (audienceRestrictions.length === 0 || audiences.length === 0 || audiences.some((a) => a !== input.expectedAudience)) {
    fail('bad_conditions', 'The Audience is not this service provider.');
  }
  const subject = child(assertion, SAML_NS, 'Subject');
  const nameId = subject ? child(subject, SAML_NS, 'NameID') : undefined;
  if (!nameId || !textOf(nameId).trim()) fail('bad_subject', 'The Assertion has no NameID.');
  const nameIdFormat = attr(nameId, 'Format') ?? '';
  const confirmations = subject ? childAll(subject, SAML_NS, 'SubjectConfirmation') : [];
  const bearer = confirmations.find((c) => attr(c, 'Method') === 'urn:oasis:names:tc:SAML:2.0:cm:bearer');
  if (!bearer) fail('bad_subject', 'The Assertion has no bearer SubjectConfirmation.');
  const confData = child(bearer, SAML_NS, 'SubjectConfirmationData');
  if (!confData) fail('bad_subject', 'The bearer SubjectConfirmation has no SubjectConfirmationData.');
  {
    const confNotOnOrAfterRaw = attr(confData, 'NotOnOrAfter');
    if (confNotOnOrAfterRaw === undefined) fail('bad_subject', 'The SubjectConfirmationData has no NotOnOrAfter.');
    const confNotOnOrAfter = parseInstant(confNotOnOrAfterRaw, 'SubjectConfirmationData NotOnOrAfter');
    if (now.getTime() >= confNotOnOrAfter.getTime() + SKEW_MS) fail('bad_conditions', 'The SubjectConfirmation has expired.');
    const confIrt = attr(confData, 'InResponseTo');
    if (confIrt !== undefined && confIrt !== inResponseTo) fail('bad_conditions', 'The SubjectConfirmation answers another request.');
    const recipient = attr(confData, 'Recipient');
    if (!recipient || recipient !== input.acsUrl) fail('bad_conditions', 'The SubjectConfirmation Recipient is not this ACS.');
  }
  const authn = child(assertion, SAML_NS, 'AuthnStatement');
  if (!authn || !attr(authn, 'AuthnInstant')) fail('bad_subject', 'The Assertion has no AuthnStatement.');
  const attrs = new Map<string, string>();
  const attrsAll = new Map<string, string[]>();
  const stmt = child(assertion, SAML_NS, 'AttributeStatement');
  if (stmt) {
    for (const a of childAll(stmt, SAML_NS, 'Attribute')) {
      const name = attr(a, 'Name') ?? '';
      const friendly = attr(a, 'FriendlyName') ?? '';
      const values = childAll(a, SAML_NS, 'AttributeValue').map((v) => textOf(v).trim()).filter((v) => v !== '');
      for (const key of [name, friendly]) {
        if (key && values.length > 0 && !attrsAll.has(key)) {
          attrsAll.set(key, values);
          attrs.set(key, values[0]!);
        }
      }
    }
  }
  return {
    responseId,
    assertionId,
    nameId: textOf(nameId).trim(),
    nameIdFormat,
    attributes: Object.fromEntries(attrs),
    attributesAll: Object.fromEntries(attrsAll),
    notOnOrAfter,
    inResponseTo,
  };
}

export function escapeXmlAttr(s: string): string {
  return escapeAttr(s);
}

/** The Issuer text of a SAML Response, or '' when the document has none. Parses strictly; throws SamlError on malformed XML. */
export function responseIssuer(xml: string): string {
  const root = parseXml(xml);
  if (root.local !== 'Response' || (root.namespaces[root.prefix] ?? '') !== SAMLP_NS) return '';
  const issuer = child(root, SAML_NS, 'Issuer');
  return issuer ? textOf(issuer).trim() : '';
}


/** The SP metadata document for this service provider (no KeyDescriptor: AuthnRequests are unsigned). */
export function buildSpMetadata(entityId: string, acsUrl: string, nameIdFormat: string, wantAssertionsSigned: boolean, sloUrl = ''): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${escapeAttr(entityId)}">\n`
    + `  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="${wantAssertionsSigned ? 'true' : 'false'}" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">\n`
    + `    <md:NameIDFormat>${escapeAttr(nameIdFormat)}</md:NameIDFormat>\n`
    + `    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${escapeAttr(acsUrl)}" index="0" isDefault="true" />\n`
    + (sloUrl ? `    <md:SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${escapeAttr(sloUrl)}" />\n` : '')
    + `  </md:SPSSODescriptor>\n</md:EntityDescriptor>\n`;
}

export interface IdpMetadata {
  entityId: string;
  ssoUrl: string;
  sloUrl: string;
  certificatePem: string;
  nameIdFormats: string[];
}


/** Parses IdP metadata XML (admin-pasted or fetched from the metadata URL): entity id, HTTP-Redirect SSO URL, signing certificate. */
export function parseIdpMetadata(xml: string): IdpMetadata {
  const root = parseXml(xml);
  const find = (el: XmlElement, local: string): XmlElement | undefined => {
    if (el.local === local) return el;
    for (const c of children(el)) { const r = find(c, local); if (r) return r; }
    return undefined;
  };
  const findAll = (el: XmlElement, local: string, out: XmlElement[] = []): XmlElement[] => {
    if (el.local === local) out.push(el);
    for (const c of children(el)) findAll(c, local, out);
    return out;
  };
  const descriptor = root.local === 'EntityDescriptor' ? root : find(root, 'EntityDescriptor');
  if (!descriptor) fail('invalid_metadata', 'The metadata has no EntityDescriptor.');
  const entityId = (attr(descriptor!, 'entityID') ?? '').trim();
  const idp = find(descriptor!, 'IDPSSODescriptor');
  if (!entityId || !idp) fail('invalid_metadata', 'The metadata has no IdP entity id or IDPSSODescriptor.');
  const services = findAll(idp!, 'SingleSignOnService');
  const redirect = services.find((x) => (attr(x, 'Binding') ?? '').endsWith('HTTP-Redirect'));
  const post = services.find((x) => (attr(x, 'Binding') ?? '').endsWith('HTTP-POST'));
  const ssoUrl = (attr(redirect ?? post ?? services[0]!, 'Location') ?? '').trim();
  if (!ssoUrl) fail('invalid_metadata', 'The metadata has no SingleSignOnService location.');
  const sloServices = findAll(idp!, 'SingleLogoutService');
  const sloPost = sloServices.find((x) => (attr(x, 'Binding') ?? '').endsWith('HTTP-POST'));
  const sloUrl = (attr(sloPost ?? sloServices[0] ?? { attrs: [] } as unknown as XmlElement, 'Location') ?? '').trim();
  const keyDescriptors = findAll(idp!, 'KeyDescriptor');
  const signing = keyDescriptors.find((k) => (attr(k, 'use') ?? 'signing') === 'signing') ?? keyDescriptors[0];
  const certEl = signing ? find(signing, 'X509Certificate') : undefined;
  const certB64 = certEl ? textOf(certEl).replace(/\s+/g, '') : '';
  if (!certB64) fail('invalid_metadata', 'The metadata has no signing certificate.');
  const lines = certB64.match(/.{1,64}/g) ?? [];
  const certificatePem = `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----`;
  const nameIdFormats = findAll(idp!, 'NameIDFormat').map((x) => textOf(x).trim()).filter(Boolean);
  return { entityId, ssoUrl, sloUrl, certificatePem, nameIdFormats };
}

/** A new AuthnRequest id (XML ID: letter/underscore first). */
export function newSamlRequestId(): string {
  return `_${randomBytes(20).toString('hex')}`;
}

/** The HTTP-Redirect binding URL that starts SP-initiated sign-in (deflated AuthnRequest + RelayState). */
export function buildAuthnRedirectUrl(opts: {
  idpSsoUrl: string; requestId: string; spEntityId: string; acsUrl: string; nameIdFormat: string; relayState: string;
}): string {
  const instant = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const xml = `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"`
    + ` ID="${escapeAttr(opts.requestId)}" Version="2.0" IssueInstant="${instant}" Destination="${escapeAttr(opts.idpSsoUrl)}"`
    + ` AssertionConsumerServiceURL="${escapeAttr(opts.acsUrl)}" ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST">`
    + `<saml:Issuer>${escapeAttr(opts.spEntityId)}</saml:Issuer>`
    + `<samlp:NameIDPolicy Format="${escapeAttr(opts.nameIdFormat)}" AllowCreate="true"/></samlp:AuthnRequest>`;
  const encoded = deflateRawSync(Buffer.from(xml, 'utf8')).toString('base64');
  const sep = opts.idpSsoUrl.includes('?') ? '&' : '?';
  return `${opts.idpSsoUrl}${sep}SAMLRequest=${encodeURIComponent(encoded)}&RelayState=${encodeURIComponent(opts.relayState)}`;
}

/**
 * SP-initiated single logout (HTTP-Redirect binding): the LogoutRequest for the signed-in
 * person's NameID, deflated like the AuthnRequest. Requests are unsigned, matching the SP
 * metadata (AuthnRequestsSigned="false"); the local sessions are revoked before the redirect,
 * so a refused IdP logout can never keep a local session alive.
 */
export function buildSamlLogoutRedirectUrl(opts: {
  idpSloUrl: string; requestId: string; spEntityId: string; nameId: string; nameIdFormat: string; relayState: string;
}): string {
  const instant = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const xml = `<samlp:LogoutRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"`
    + ` ID="${escapeAttr(opts.requestId)}" Version="2.0" IssueInstant="${instant}" Destination="${escapeAttr(opts.idpSloUrl)}">`
    + `<saml:Issuer>${escapeAttr(opts.spEntityId)}</saml:Issuer>`
    + `<saml:NameID Format="${escapeAttr(opts.nameIdFormat)}">${escapeAttr(opts.nameId)}</saml:NameID></samlp:LogoutRequest>`;
  const encoded = deflateRawSync(Buffer.from(xml, 'utf8')).toString('base64');
  const sep = opts.idpSloUrl.includes('?') ? '&' : '?';
  return `${opts.idpSloUrl}${sep}SAMLRequest=${encodeURIComponent(encoded)}&RelayState=${encodeURIComponent(opts.relayState)}`;
}

export interface SamlGroupMapping { idp_group: string; local_group: string }

/**
 * Maps the IdP group values of one assertion to local group names: an explicit mapping row wins; with no
 * mapping rows at all the IdP names are used as-is (the LDAP same-name rule). Unmapped values are dropped
 * when mapping rows exist, so an IdP group never creates a local group the admin did not name.
 */
export function mapSamlGroups(values: string[], mapping: SamlGroupMapping[]): string[] {
  const clean = [...new Set(values.map((v) => v.trim()).filter(Boolean))];
  if (mapping.length === 0) return clean.slice(0, 100);
  const byIdp = new Map(mapping.map((m) => [m.idp_group.trim(), m.local_group.trim()]));
  return [...new Set(clean.map((v) => byIdp.get(v)).filter((v): v is string => !!v))].slice(0, 100);
}

export interface SamlLogoutRequest { requestId: string; nameId: string; sessionIndex: string }

/**
 * Verifies an IdP-initiated SAML LogoutRequest (HTTP-POST): structure, Issuer, IssueInstant window and a
 * required enveloped signature against the configured IdP certificate. Unsigned or mis-signed requests
 * are refused, so a forged logout can never revoke another person's sessions.
 */
export function verifySamlLogoutRequest(input: { xml: string; expectedIssuer: string; sloUrl: string; certificatePem: string; now?: Date }): SamlLogoutRequest {
  const now = input.now ?? new Date();
  const root = parseXml(input.xml);
  if (root.local !== 'LogoutRequest' || (root.namespaces[root.prefix] ?? '') !== SAMLP_NS) fail('invalid_xml', 'The root element is not a SAML LogoutRequest.');
  if (attr(root, 'Version') !== '2.0') fail('invalid_xml', 'Only SAML 2.0 is supported.');
  const requestId = attr(root, 'ID') ?? '';
  if (!requestId) fail('invalid_xml', 'The LogoutRequest has no ID.');
  const issueInstant = parseInstant(attr(root, 'IssueInstant'), 'IssueInstant');
  if (Math.abs(now.getTime() - issueInstant.getTime()) > 24 * 3600_000) fail('bad_conditions', 'The LogoutRequest IssueInstant is too far from now.');
  const destination = attr(root, 'Destination');
  if (destination && input.sloUrl && destination !== input.sloUrl) fail('bad_conditions', 'The LogoutRequest Destination is not this SLO endpoint.');
  const issuer = child(root, SAML_NS, 'Issuer');
  if (!issuer || textOf(issuer).trim() !== input.expectedIssuer) fail('bad_issuer', 'The LogoutRequest Issuer is not the configured identity provider.');
  const docs = new Map<string, XmlElement>();
  const index = (el: XmlElement): void => {
    const id = attr(el, 'ID');
    if (id) {
      if (docs.has(id)) fail('invalid_xml', 'An ID is used by more than one element.');
      docs.set(id, el);
    }
    for (const c of children(el)) index(c);
  };
  index(root);
  const sigs = childAll(root, DS_NS, 'Signature');
  if (sigs.length === 0) fail('bad_signature', 'The LogoutRequest carries no signature.');
  const certB64 = input.certificatePem
    .replace('-----BEGIN CERTIFICATE-----', '')
    .replace('-----END CERTIFICATE-----', '')
    .replace(/\s+/g, '');
  if (!certB64) fail('bad_signature', 'The identity provider has no certificate.');
  for (const s of sigs) verifySignature(s, docs, input.certificatePem, certB64, [root]);
  const nameIdEl = child(root, SAML_NS, 'NameID');
  const nameId = nameIdEl ? textOf(nameIdEl).trim() : '';
  if (!nameId) fail('invalid_xml', 'The LogoutRequest has no NameID.');
  const sessionIndexEl = child(root, SAMLP_NS, 'SessionIndex');
  return { requestId, nameId, sessionIndex: sessionIndexEl ? textOf(sessionIndexEl).trim() : '' };
}

/** The unsigned LogoutResponse posted back to the IdP SLO URL (Success); the revocation already happened. */
export function buildLogoutResponse(opts: { idpSloUrl: string; spEntityId: string; inResponseTo: string }): string {
  const instant = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const xml = `<samlp:LogoutResponse xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"`
    + ` ID="${escapeAttr(newSamlRequestId())}" Version="2.0" IssueInstant="${instant}" Destination="${escapeAttr(opts.idpSloUrl)}"`
    + ` InResponseTo="${escapeAttr(opts.inResponseTo)}"><saml:Issuer>${escapeAttr(opts.spEntityId)}</saml:Issuer>`
    + `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status></samlp:LogoutResponse>`;
  return Buffer.from(xml, 'utf8').toString('base64');
}
