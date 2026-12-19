import { execFileSync } from 'node:child_process';
import { createHash, createSign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  buildAuthnRedirectUrl, buildSamlLogoutRedirectUrl, canonicalizeExclusive, mapSamlGroups, parseIdpMetadata, parseXml,
  verifySamlLogoutRequest, verifySamlResponse, withoutSignature, type XmlElement,
} from '../src/sso/saml';
import { buildOidcLogoutUrl } from '../src/sso/oidc';

/**
 * Migration 9632 SAML 2.0 carrier: the assertion validation the ACS runs, against a TEST-ONLY self-signed IdP
 * certificate generated when the suite starts (CN=test-idp.example.invalid; no private key in the repository).
 */
const keyDir = mkdtempSync(join(tmpdir(), 'saml-sso-test-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test-idp.example.invalid', '-keyout', join(keyDir, 'k.pem'), '-out', join(keyDir, 'c.pem')], { stdio: 'ignore' });
const TEST_CERT = readFileSync(join(keyDir, 'c.pem'), 'utf8').trim();
const TEST_KEY = readFileSync(join(keyDir, 'k.pem'), 'utf8').trim();
rmSync(keyDir, { recursive: true, force: true });

const SP_ENTITY = 'https://sp.example.invalid/api/v1/auth/sso/saml';
const SP_ACS = 'https://sp.example.invalid/api/v1/auth/sso/saml/acs';
const IDP_ENTITY = 'https://idp.example.invalid/metadata';

function elByLocal(root: XmlElement, local: string): XmlElement {
  const found = root.nodes.find((n): n is XmlElement => typeof n !== 'string' && n.local === local);
  if (!found) throw new Error(`no <${local}> in fixture`);
  return found;
}

interface FixtureOpts {
  email?: string; audience?: string; notOnOrAfter?: Date; sign?: boolean; unsigned?: boolean;
  groups?: string[]; inResponseTo?: string;
}

/** A Response for the test IdP (two passes: digest, then signature over the SignedInfo). */
function signedResponse(o: FixtureOpts = {}): string {
  const now = new Date();
  const instant = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const nb = new Date(now.getTime() - 5 * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const noa = (o.notOnOrAfter ?? new Date(now.getTime() + 5 * 60_000)).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const irt = o.inResponseTo ?? '_req-test';
  const email = o.email ?? 'saml.user@example.invalid';
  const audience = o.audience ?? SP_ENTITY;
  const certB64 = TEST_CERT.replace('-----BEGIN CERTIFICATE-----', '').replace('-----END CERTIFICATE-----', '').replace(/\s+/g, '');
  const groupValues = (o.groups ?? ['Engineering', 'PMO']).map((g) => `<saml:AttributeValue>${g}</saml:AttributeValue>`).join('');
  const build = (digest: string, sig: string): string =>
    `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" ID="_resp-1" Version="2.0" IssueInstant="${instant}" InResponseTo="${irt}" Destination="${SP_ACS}"><saml:Issuer>${IDP_ENTITY}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status><saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" ID="_assert-1" Version="2.0" IssueInstant="${instant}"><saml:Issuer>${IDP_ENTITY}</saml:Issuer>${o.unsigned ? '' : `<ds:Signature><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/><ds:Reference URI="#_assert-1"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/><ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/></ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue>${digest}</ds:DigestValue></ds:Reference></ds:SignedInfo><ds:SignatureValue>${sig}</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certB64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></ds:Signature>`}<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${email}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${noa}" Recipient="${SP_ACS}" InResponseTo="${irt}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${nb}" NotOnOrAfter="${noa}"><saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="${instant}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement><saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>${email}</saml:AttributeValue></saml:Attribute><saml:Attribute Name="displayName"><saml:AttributeValue>SAML User</saml:AttributeValue></saml:Attribute><saml:Attribute Name="groups">${groupValues}</saml:Attribute></saml:AttributeStatement></saml:Assertion></samlp:Response>`;
  const placeholder = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
  if (o.unsigned) return build(placeholder, placeholder);
  const doc = parseXml(build(placeholder, placeholder));
  const assertion = elByLocal(doc, 'Assertion');
  const digest = createHash('sha256').update(canonicalizeExclusive(withoutSignature(assertion)), 'utf8').digest('base64');
  if (o.sign === false) return build(digest, placeholder);
  const doc2 = parseXml(build(digest, placeholder));
  const signedInfo = elByLocal(elByLocal(elByLocal(doc2, 'Assertion'), 'Signature'), 'SignedInfo');
  const sig = createSign('RSA-SHA256').update(canonicalizeExclusive(signedInfo), 'utf8').sign(TEST_KEY, 'base64');
  return build(digest, sig);
}

const verify = (xml: string) => verifySamlResponse({
  xml, expectedIssuer: IDP_ENTITY, expectedAudience: SP_ENTITY, acsUrl: SP_ACS, certificatePem: TEST_CERT,
});

describe('SAML 2.0 assertion validation (9632)', () => {
  it('accepts a valid signed assertion and reads attributes and groups', () => {
    const a = verify(signedResponse());
    expect(a.nameId).toBe('saml.user@example.invalid');
    expect(a.attributes.email).toBe('saml.user@example.invalid');
    expect(a.attributes.displayName).toBe('SAML User');
    expect(a.attributesAll.groups).toEqual(['Engineering', 'PMO']);
    expect(a.inResponseTo).toBe('_req-test');
  });

  it('rejects an unsigned assertion', () => {
    expect(() => verify(signedResponse({ unsigned: true }))).toThrow(/no signature|not signed/);
  });

  it('rejects a bad signature', () => {
    expect(() => verify(signedResponse({ sign: false }))).toThrow(/signature/);
  });

  it('rejects XXE / DOCTYPE and a second (wrapping) assertion', () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE samlp:Response [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>`
      + signedResponse().replace('saml.user@example.invalid', '&xxe;');
    expect(() => verify(xxe)).toThrow();
    const signed = signedResponse();
    const assertion = signed.slice(signed.indexOf('<saml:Assertion'), signed.indexOf('</saml:Assertion>') + '</saml:Assertion>'.length);
    const wrapped = signed.replace('</samlp:Response>', `${assertion.replace('_assert-1', '_assert-2')}</samlp:Response>`);
    expect(() => verify(wrapped)).toThrow(/Exactly one Assertion|more than one element/);
  });

  it('rejects an assertion tampered with after signing', () => {
    const tampered = signedResponse().replaceAll('saml.user@example.invalid', 'attacker@example.invalid');
    expect(() => verify(tampered)).toThrow(/digest|signature/);
  });

  it('rejects an expired assertion', () => {
    expect(() => verify(signedResponse({ notOnOrAfter: new Date(Date.now() - 60 * 60_000) }))).toThrow(/expired/);
  });

  it('rejects the wrong audience', () => {
    expect(() => verify(signedResponse({ audience: 'https://other.example.invalid' }))).toThrow(/Audience/);
  });

  it('maps IdP groups through the configured mapping, dropping unmapped groups', () => {
    expect(mapSamlGroups(['Engineering', 'PMO', 'Guests'], [
      { idp_group: 'Engineering', local_group: 'Site Engineers' },
      { idp_group: 'PMO', local_group: 'PMO Team' },
    ])).toEqual(['Site Engineers', 'PMO Team']);
    expect(mapSamlGroups(['Engineering'], [])).toEqual(['Engineering']);
  });

  it('parses IdP metadata XML (entity, SSO URL, signing certificate)', () => {
    const certB64 = TEST_CERT.replace('-----BEGIN CERTIFICATE-----', '').replace('-----END CERTIFICATE-----', '').replace(/\s+/g, '');
    const xml = `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="${IDP_ENTITY}"><md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><md:KeyDescriptor use="signing"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certB64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor><md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat><md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.example.invalid/sso"/></md:IDPSSODescriptor></md:EntityDescriptor>`;
    const meta = parseIdpMetadata(xml);
    expect(meta.entityId).toBe(IDP_ENTITY);
    expect(meta.ssoUrl).toBe('https://idp.example.invalid/sso');
    expect(meta.certificatePem).toContain('BEGIN CERTIFICATE');
    expect(meta.nameIdFormats).toEqual(['urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress']);
  });

  it('builds the HTTP-Redirect AuthnRequest', () => {
    const url = buildAuthnRedirectUrl({
      idpSsoUrl: 'https://idp.example.invalid/sso', requestId: '_req-9', spEntityId: SP_ENTITY,
      acsUrl: SP_ACS, nameIdFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', relayState: '/',
    });
    const enc = new URL(url).searchParams.get('SAMLRequest') ?? '';
    const xml = inflateRawSync(Buffer.from(enc, 'base64')).toString('utf8');
    expect(xml).toContain('ID="_req-9"');
    expect(xml).toContain(`AssertionConsumerServiceURL="${SP_ACS}"`);
    expect(new URL(url).searchParams.get('RelayState')).toBe('/');
  });

  it('builds the RP-initiated OIDC end-session URL (9632)', () => {
    const url = new URL(buildOidcLogoutUrl(
      'https://login.microsoftonline.com/11111111-1111-1111-1111-111111111111/oauth2/v2.0/logout',
      '22222222-2222-2222-2222-222222222222', 'https://app.example.invalid/login'));
    expect(url.origin + url.pathname).toBe('https://login.microsoftonline.com/11111111-1111-1111-1111-111111111111/oauth2/v2.0/logout');
    expect(url.searchParams.get('client_id')).toBe('22222222-2222-2222-2222-222222222222');
    expect(url.searchParams.get('post_logout_redirect_uri')).toBe('https://app.example.invalid/login');
    // No configured public app URL: the relative value is omitted, never sent.
    const bare = new URL(buildOidcLogoutUrl(
      'https://login.microsoftonline.com/11111111-1111-1111-1111-111111111111/oauth2/v2.0/logout',
      '22222222-2222-2222-2222-222222222222', ''));
    expect(bare.searchParams.get('client_id')).toBe('22222222-2222-2222-2222-222222222222');
    expect(bare.searchParams.has('post_logout_redirect_uri')).toBe(false);
  });

  it('builds the SP-initiated HTTP-Redirect LogoutRequest', () => {
    const url = buildSamlLogoutRedirectUrl({
      idpSloUrl: 'https://idp.example.invalid/slo', requestId: '_lo-9', spEntityId: SP_ENTITY,
      nameId: 'saml.user@example.invalid',
      nameIdFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', relayState: '/login',
    });
    const enc = new URL(url).searchParams.get('SAMLRequest') ?? '';
    const xml = inflateRawSync(Buffer.from(enc, 'base64')).toString('utf8');
    expect(xml).toContain('LogoutRequest');
    expect(xml).toContain('ID="_lo-9"');
    expect(xml).toContain('Destination="https://idp.example.invalid/slo"');
    expect(xml).toContain('saml.user@example.invalid');
    expect(new URL(url).searchParams.get('RelayState')).toBe('/login');
  });

  it('rejects an unsigned LogoutRequest and parses the SLO URL from metadata (batch D)', () => {
    const instant = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const xml = `<samlp:LogoutRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_lo-1" Version="2.0" IssueInstant="${instant}"><saml:Issuer>${IDP_ENTITY}</saml:Issuer><saml:NameID>saml.user@example.invalid</saml:NameID></samlp:LogoutRequest>`;
    expect(() => verifySamlLogoutRequest({
      xml, expectedIssuer: IDP_ENTITY, sloUrl: 'https://sp.example.invalid/api/v1/auth/sso/saml/slo', certificatePem: TEST_CERT,
    })).toThrow();
    const certB64 = TEST_CERT.replace('-----BEGIN CERTIFICATE-----', '').replace('-----END CERTIFICATE-----', '').replace(/\s+/g, '');
    const meta = parseIdpMetadata(`<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="${IDP_ENTITY}"><md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><md:KeyDescriptor use="signing"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certB64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor><md:SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="https://idp.example.invalid/slo"/><md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.example.invalid/sso"/></md:IDPSSODescriptor></md:EntityDescriptor>`);
    expect(meta.sloUrl).toBe('https://idp.example.invalid/slo');
  });
});
