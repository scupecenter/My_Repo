import { randomBytes } from 'node:crypto';
import { SAML, ValidateInResponseTo, type Profile } from '@node-saml/node-saml';
import { DOMParser } from '@xmldom/xmldom';

/**
 * SAML 2.0 sign-in (migration 9632, architecture item 23): ONE stack on the
 * maintained library. `@node-saml/node-saml` builds the AuthnRequest and
 * LogoutRequest, generates the SP metadata, and validates the Response and
 * the IdP LogoutRequest — XML parsing, Exclusive Canonicalization and the
 * RSA signature check are the library's (xml-crypto), never hand-rolled
 * here. A signature is always required: by default the Assertion itself must
 * be signed (saml_require_signed_assertions); with that off, a signed
 * Response is required instead, and an unsigned message is refused either
 * way. On top of the library's verified assertion this file keeps the
 * product's own strictness: exactly the configured issuer/audience, the
 * bearer SubjectConfirmation recipient is this ACS, its InResponseTo is the
 * request this service issued, an AuthnStatement is present, and DOCTYPE /
 * XXE documents are refused before any parser sees them.
 *
 * `@xmldom/xmldom` is used only where the library has no door: reading the
 * admin-supplied IdP metadata document, and the structural pre-checks above
 * (root element, Destination, InResponseTo) on the Response envelope. It
 * never decides trust: every value that signs a person in comes from the
 * library-verified assertion.
 */

class SamlError extends Error {
  constructor(public readonly code: string, detail: string) {
    super(detail);
    this.name = 'SamlError';
  }
}

function fail(code: string, detail: string): never {
  throw new SamlError(code, detail);
}

const MAX_XML_BYTES = 512_000;

/** Refuses DTD/XXE and oversize documents before any XML parser runs. */
function checkedXml(xml: string): string {
  if (!xml || xml.length > MAX_XML_BYTES) fail('invalid_xml', 'The SAML document is empty or too large.');
  if (/<!DOCTYPE/i.test(xml) || /<!ENTITY/i.test(xml)) fail('invalid_xml', 'A DOCTYPE is not allowed.');
  return xml;
}

interface Envelope { rootLocal: string; attrs: Record<string, string> }
type DomElement = NonNullable<ReturnType<DOMParser['parseFromString']>['documentElement']>;

/** The root element name and attributes of one SAML message (structural only, never trusted). */
function envelopeOf(xml: string): Envelope {
  const doc = new DOMParser({
    onError: () => { throw new Error('parse'); },
  }).parseFromString(checkedXml(xml), 'text/xml');
  const root = doc.documentElement;
  if (!root) fail('invalid_xml', 'The document has no root element.');
  const attrs: Record<string, string> = {};
  for (let i = 0; i < root.attributes.length; i++) {
    const a = root.attributes.item(i);
    if (a) attrs[a.name] = a.value;
  }
  return { rootLocal: root.localName ?? root.tagName, attrs };
}

export interface SamlAssertion {
  responseId: string;
  assertionId: string;
  nameId: string;
  nameIdFormat: string;
  sessionIndex: string;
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

type XmlJs = Record<string, unknown>;
const asArray = (v: unknown): XmlJs[] => (Array.isArray(v) ? v as XmlJs[] : v && typeof v === 'object' ? [v as XmlJs] : []);
const attrsOf = (v: unknown): Record<string, string> => {
  const a = (v as XmlJs | undefined)?.['$'];
  return a && typeof a === 'object' ? a as Record<string, string> : {};
};
const textOf = (v: unknown): string => {
  if (typeof v === 'string') return v;
  const t = (v as XmlJs | undefined)?.['_'];
  return typeof t === 'string' ? t : '';
};

function samlClient(opts: {
  idpCert: string; spEntityId: string; acsUrl: string; idpIssuer?: string;
  audience?: string; entryPoint?: string; logoutUrl?: string; sloUrl?: string;
  nameIdFormat?: string; wantAssertionsSigned?: boolean; clockSkewMs?: number;
  requestId?: string;
}): SAML {
  return new SAML({
    idpCert: opts.idpCert,
    issuer: opts.spEntityId,
    callbackUrl: opts.acsUrl,
    ...(opts.audience ? { audience: opts.audience } : {}),
    ...(opts.idpIssuer ? { idpIssuer: opts.idpIssuer } : {}),
    ...(opts.entryPoint ? { entryPoint: opts.entryPoint } : {}),
    ...(opts.logoutUrl ? { logoutUrl: opts.logoutUrl } : {}),
    ...(opts.sloUrl ? { logoutCallbackUrl: opts.sloUrl } : {}),
    ...(opts.nameIdFormat ? { identifierFormat: opts.nameIdFormat } : {}),
    // A signature is always required. Signed-assertion mode (the default)
    // does not also demand a signed Response (Entra signs the assertion);
    // with it off, the Response itself must be signed. Unsigned is refused
    // in both modes by the library.
    wantAssertionsSigned: opts.wantAssertionsSigned !== false,
    wantAuthnResponseSigned: opts.wantAssertionsSigned === false,
    acceptedClockSkewMs: opts.clockSkewMs ?? DEFAULT_SKEW_MS,
    // InResponseTo is bound by this service to its single-use state row and
    // the browser cookie; the library must not keep its own request cache.
    validateInResponseTo: ValidateInResponseTo.never,
    ...(opts.requestId ? { generateUniqueId: () => opts.requestId! } : {}),
  });
}

/**
 * Verifies a SAML Response end to end through the library: structure,
 * Status, Issuer, every Signature (digest + RSA against the configured IdP
 * certificate), Conditions (time window, Audience) — then the product's
 * bearer-confirmation checks on the verified assertion. Throws SamlError on
 * the first failure; the caller maps every code to the same generic 401.
 * Only a Response to a request this service sent is accepted (no
 * unsolicited, IdP-initiated Response): InResponseTo must be present, and
 * the caller proves it is the single-use request this browser started.
 */
export async function verifySamlResponse(input: SamlVerifyInput): Promise<SamlAssertion> {
  const env = envelopeOf(input.xml);
  if (env.rootLocal !== 'Response') fail('invalid_xml', 'The root element is not a SAML Response.');
  if (env.attrs.Version !== '2.0') fail('invalid_xml', 'Only SAML 2.0 is supported.');
  const responseId = env.attrs.ID ?? '';
  if (!responseId) fail('invalid_xml', 'The Response has no ID.');
  const inResponseTo = env.attrs.InResponseTo ?? '';
  if (!inResponseTo) fail('bad_conditions', 'The Response is not an answer to a request (no InResponseTo).');
  if (!env.attrs.Destination || env.attrs.Destination !== input.acsUrl) {
    fail('bad_conditions', 'The Response Destination is not this ACS.');
  }
  const issueInstant = new Date(env.attrs.IssueInstant ?? '');
  const now = input.now ?? new Date();
  if (Number.isNaN(issueInstant.getTime())
      || Math.abs(now.getTime() - issueInstant.getTime()) > 24 * 3600_000) {
    fail('bad_conditions', 'The Response IssueInstant is too far from now.');
  }
  if (!input.certificatePem.includes('BEGIN CERTIFICATE')) fail('bad_signature', 'The identity provider has no certificate.');

  let profile: Profile | null;
  try {
    const result = await samlClient({
      idpCert: input.certificatePem,
      spEntityId: input.expectedAudience,
      acsUrl: input.acsUrl,
      idpIssuer: input.expectedIssuer,
      audience: input.expectedAudience,
      wantAssertionsSigned: input.requireSignedAssertion !== false,
      clockSkewMs: input.clockSkewMs,
    }).validatePostResponseAsync({
      SAMLResponse: Buffer.from(input.xml, 'utf8').toString('base64'),
    });
    profile = result.profile;
    if (result.loggedOut || !profile) fail('bad_status', 'The IdP did not return a sign-in assertion.');
  } catch (e) {
    if (e instanceof SamlError) throw e;
    const message = e instanceof Error ? e.message : 'invalid response';
    if (/signature/i.test(message)) fail('bad_signature', 'The signature does not verify.');
    if (/audience/i.test(message)) fail('bad_conditions', 'The Audience is not this service provider.');
    if (/expired|not yet valid|conditions|subject confirmation/i.test(message)) fail('bad_conditions', 'The Assertion has expired or is not yet valid.');
    if (/issuer/i.test(message)) fail('bad_issuer', 'The Assertion Issuer is not the configured identity provider.');
    if (/multiple assertions/i.test(message)) fail('invalid_xml', 'Exactly one Assertion is supported.');
    fail('invalid_xml', message.slice(0, 200));
  }
  const p = profile!;
  if (p.issuer !== input.expectedIssuer) fail('bad_issuer', 'The Assertion Issuer is not the configured identity provider.');
  if (!p.nameID) fail('bad_subject', 'The Assertion has no NameID.');
  if (p.inResponseTo && p.inResponseTo !== inResponseTo) {
    fail('bad_conditions', 'The SubjectConfirmation answers another request.');
  }

  // The verified assertion, as the library parsed it after the signature
  // check: replay id, conditions window, bearer recipient, attributes.
  const assertionDoc = (p.getAssertion?.() ?? {}) as XmlJs;
  const assertion = (assertionDoc.Assertion ?? assertionDoc) as XmlJs;
  const assertionId = attrsOf(assertion).ID ?? (typeof p.ID === 'string' ? p.ID : '');
  if (!assertionId) fail('invalid_xml', 'The Assertion has no ID.');
  const conditions = asArray(assertion.Conditions)[0];
  const notOnOrAfterRaw = conditions ? attrsOf(conditions).NotOnOrAfter : undefined;
  const notOnOrAfter = new Date(notOnOrAfterRaw ?? '');
  if (Number.isNaN(notOnOrAfter.getTime())) fail('bad_conditions', 'The Assertion has no Conditions NotOnOrAfter.');
  const subject = asArray(assertion.Subject)[0];
  const confirmations = subject ? asArray(subject.SubjectConfirmation) : [];
  const bearer = confirmations.find((c) => attrsOf(c).Method === 'urn:oasis:names:tc:SAML:2.0:cm:bearer');
  if (!bearer) fail('bad_subject', 'The Assertion has no bearer SubjectConfirmation.');
  const confData = asArray(bearer.SubjectConfirmationData)[0];
  if (!confData) fail('bad_subject', 'The bearer SubjectConfirmation has no SubjectConfirmationData.');
  const conf = attrsOf(confData);
  if (!conf.Recipient || conf.Recipient !== input.acsUrl) {
    fail('bad_conditions', 'The SubjectConfirmation Recipient is not this ACS.');
  }
  if (conf.InResponseTo && conf.InResponseTo !== inResponseTo) {
    fail('bad_conditions', 'The SubjectConfirmation answers another request.');
  }
  const authn = asArray(assertion.AuthnStatement)[0];
  if (!authn || !attrsOf(authn).AuthnInstant) fail('bad_subject', 'The Assertion has no AuthnStatement.');

  const attrs = new Map<string, string>();
  const attrsAll = new Map<string, string[]>();
  const stmt = asArray(assertion.AttributeStatement)[0];
  if (stmt) {
    for (const a of asArray(stmt.Attribute)) {
      const name = attrsOf(a).Name ?? '';
      const friendly = attrsOf(a).FriendlyName ?? '';
      const values = asArray(a.AttributeValue).map((v) => textOf(v).trim()).filter(Boolean);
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
    nameId: p.nameID.trim(),
    nameIdFormat: p.nameIDFormat ?? '',
    sessionIndex: p.sessionIndex ?? '',
    attributes: Object.fromEntries(attrs),
    attributesAll: Object.fromEntries(attrsAll),
    notOnOrAfter,
    inResponseTo,
  };
}

/** The SP metadata document for this service provider, generated by the library (AuthnRequests unsigned). */
export function buildSpMetadata(entityId: string, acsUrl: string, nameIdFormat: string, wantAssertionsSigned: boolean, sloUrl = ''): string {
  const xml = samlClient({
    idpCert: 'unused-for-metadata',
    spEntityId: entityId,
    acsUrl,
    nameIdFormat,
    wantAssertionsSigned,
    ...(sloUrl ? { sloUrl } : {}),
  }).generateServiceProviderMetadata(null);
  return xml.endsWith('\n') ? xml : `${xml}\n`;
}

export interface IdpMetadata {
  entityId: string;
  ssoUrl: string;
  sloUrl: string;
  certificatePem: string;
  nameIdFormats: string[];
}

/**
 * Parses IdP metadata XML (admin-pasted or fetched from the metadata URL):
 * entity id, HTTP-Redirect SSO URL, SLO URL, signing certificate. This is
 * configuration reading, not trust: the certificate it returns is stored
 * sealed and only ever used by the library to verify signatures.
 */
export function parseIdpMetadata(xml: string): IdpMetadata {
  const doc = new DOMParser({
    onError: () => { throw new Error('parse'); },
  }).parseFromString(checkedXml(xml), 'text/xml');
  const all = (local: string): DomElement[] => {
    const out: DomElement[] = [];
    const walk = (el: DomElement): void => {
      if ((el.localName ?? el.tagName) === local) out.push(el);
      for (let i = 0; i < el.childNodes.length; i++) {
        const c = el.childNodes.item(i);
        if (c && c.nodeType === 1) walk(c as DomElement);
      }
    };
    if (doc.documentElement) walk(doc.documentElement);
    return out;
  };
  const descriptor = all('EntityDescriptor')[0];
  if (!descriptor) fail('invalid_metadata', 'The metadata has no EntityDescriptor.');
  const entityId = (descriptor.getAttribute('entityID') ?? '').trim();
  const idp = all('IDPSSODescriptor')[0];
  if (!entityId || !idp) fail('invalid_metadata', 'The metadata has no IdP entity id or IDPSSODescriptor.');
  const within = (root: DomElement, local: string): DomElement[] => {
    const out: DomElement[] = [];
    const walk = (el: DomElement): void => {
      if (el !== root && (el.localName ?? el.tagName) === local) out.push(el);
      for (let i = 0; i < el.childNodes.length; i++) {
        const c = el.childNodes.item(i);
        if (c && c.nodeType === 1) walk(c as DomElement);
      }
    };
    walk(root);
    return out;
  };
  const services = within(idp, 'SingleSignOnService');
  const redirect = services.find((x) => (x.getAttribute('Binding') ?? '').endsWith('HTTP-Redirect'));
  const post = services.find((x) => (x.getAttribute('Binding') ?? '').endsWith('HTTP-POST'));
  const ssoUrl = ((redirect ?? post ?? services[0])?.getAttribute('Location') ?? '').trim();
  if (!ssoUrl) fail('invalid_metadata', 'The metadata has no SingleSignOnService location.');
  const sloServices = within(idp, 'SingleLogoutService');
  const sloPost = sloServices.find((x) => (x.getAttribute('Binding') ?? '').endsWith('HTTP-POST'));
  const sloUrl = ((sloPost ?? sloServices[0])?.getAttribute('Location') ?? '').trim();
  const keyDescriptors = within(idp, 'KeyDescriptor');
  const signing = keyDescriptors.find((k) => (k.getAttribute('use') ?? 'signing') === 'signing') ?? keyDescriptors[0];
  const certEl = signing ? within(signing, 'X509Certificate')[0] : undefined;
  const certB64 = (certEl?.textContent ?? '').replace(/\s+/g, '');
  if (!certB64) fail('invalid_metadata', 'The metadata has no signing certificate.');
  const lines = certB64.match(/.{1,64}/g) ?? [];
  const certificatePem = `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----`;
  const nameIdFormats = within(idp, 'NameIDFormat').map((x) => (x.textContent ?? '').trim()).filter(Boolean);
  return { entityId, ssoUrl, sloUrl, certificatePem, nameIdFormats };
}

/** A new AuthnRequest id (XML ID: letter/underscore first). */
export function newSamlRequestId(): string {
  return `_${randomBytes(20).toString('hex')}`;
}

/** The HTTP-Redirect binding URL that starts SP-initiated sign-in, built by the library. */
export async function buildAuthnRedirectUrl(opts: {
  idpSsoUrl: string; requestId: string; spEntityId: string; acsUrl: string; nameIdFormat: string; relayState: string;
}): Promise<string> {
  return samlClient({
    idpCert: 'unused-for-request',
    spEntityId: opts.spEntityId,
    acsUrl: opts.acsUrl,
    entryPoint: opts.idpSsoUrl,
    nameIdFormat: opts.nameIdFormat,
    requestId: opts.requestId,
  }).getAuthorizeUrlAsync(opts.relayState, undefined);
}

/**
 * SP-initiated single logout (HTTP-Redirect binding), built by the library:
 * the LogoutRequest for the signed-in person's NameID. Requests are
 * unsigned, matching the SP metadata (AuthnRequestsSigned="false"); the
 * local sessions are revoked before the redirect, so a refused IdP logout
 * can never keep a local session alive.
 */
export async function buildSamlLogoutRedirectUrl(opts: {
  idpSloUrl: string; requestId: string; spEntityId: string; nameId: string; nameIdFormat: string; relayState: string;
}): Promise<string> {
  return samlClient({
    idpCert: 'unused-for-request',
    spEntityId: opts.spEntityId,
    acsUrl: opts.idpSloUrl,
    entryPoint: opts.idpSloUrl,
    logoutUrl: opts.idpSloUrl,
    nameIdFormat: opts.nameIdFormat,
    requestId: opts.requestId,
  }).getLogoutUrlAsync(
    { nameID: opts.nameId, nameIDFormat: opts.nameIdFormat, issuer: opts.spEntityId },
    opts.relayState, {},
  );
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
 * Verifies an IdP-initiated SAML LogoutRequest (HTTP-POST) through the
 * library: structure, Issuer and a required enveloped signature against
 * the configured IdP certificate. Unsigned or mis-signed requests are
 * refused, so a forged logout can never revoke another person's sessions.
 */
export async function verifySamlLogoutRequest(input: {
  xml: string; expectedIssuer: string; sloUrl: string; certificatePem: string; now?: Date;
}): Promise<SamlLogoutRequest> {
  const env = envelopeOf(input.xml);
  if (env.rootLocal !== 'LogoutRequest') fail('invalid_xml', 'The root element is not a SAML LogoutRequest.');
  if (env.attrs.Version !== '2.0') fail('invalid_xml', 'Only SAML 2.0 is supported.');
  const requestId = env.attrs.ID ?? '';
  if (!requestId) fail('invalid_xml', 'The LogoutRequest has no ID.');
  const issueInstant = new Date(env.attrs.IssueInstant ?? '');
  const now = input.now ?? new Date();
  if (Number.isNaN(issueInstant.getTime())
      || Math.abs(now.getTime() - issueInstant.getTime()) > 24 * 3600_000) {
    fail('bad_conditions', 'The LogoutRequest IssueInstant is too far from now.');
  }
  if (env.attrs.Destination && input.sloUrl && env.attrs.Destination !== input.sloUrl) {
    fail('bad_conditions', 'The LogoutRequest Destination is not this SLO endpoint.');
  }
  if (!input.certificatePem.includes('BEGIN CERTIFICATE')) fail('bad_signature', 'The identity provider has no certificate.');
  let profile: Profile | null;
  try {
    const result = await samlClient({
      idpCert: input.certificatePem,
      spEntityId: input.expectedIssuer,
      acsUrl: input.sloUrl || 'https://invalid.example/slo',
      sloUrl: input.sloUrl || undefined,
      idpIssuer: input.expectedIssuer,
    }).validatePostRequestAsync({
      SAMLRequest: Buffer.from(input.xml, 'utf8').toString('base64'),
    });
    profile = result.profile;
    if (!result.loggedOut || !profile) fail('bad_signature', 'The LogoutRequest signature does not verify.');
  } catch (e) {
    if (e instanceof SamlError) throw e;
    fail('bad_signature', 'The LogoutRequest signature does not verify.');
  }
  const p = profile!;
  if (p.issuer !== input.expectedIssuer) fail('bad_issuer', 'The LogoutRequest Issuer is not the configured identity provider.');
  if (!p.nameID) fail('invalid_xml', 'The LogoutRequest has no NameID.');
  return {
    requestId: typeof p.ID === 'string' && p.ID ? p.ID : requestId,
    nameId: p.nameID.trim(),
    sessionIndex: p.sessionIndex ?? '',
  };
}

const escapeAttr = (s: string): string => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** The unsigned LogoutResponse posted back to the IdP SLO URL (Success); the revocation already happened. */
export function buildLogoutResponse(opts: { idpSloUrl: string; spEntityId: string; inResponseTo: string }): string {
  const instant = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const xml = `<samlp:LogoutResponse xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"`
    + ` ID="${escapeAttr(newSamlRequestId())}" Version="2.0" IssueInstant="${instant}" Destination="${escapeAttr(opts.idpSloUrl)}"`
    + ` InResponseTo="${escapeAttr(opts.inResponseTo)}"><saml:Issuer>${escapeAttr(opts.spEntityId)}</saml:Issuer>`
    + `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status></samlp:LogoutResponse>`;
  return Buffer.from(xml, 'utf8').toString('base64');
}
