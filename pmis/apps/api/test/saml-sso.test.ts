import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { SignedXml } from 'xml-crypto';
import {
  buildAuthnRedirectUrl, buildSamlLogoutRedirectUrl, buildSpMetadata, mapSamlGroups,
  parseIdpMetadata, verifySamlLogoutRequest, verifySamlResponse,
} from '../src/sso/saml';

/**
 * Migration 9632 SAML 2.0 carrier on @node-saml/node-saml: the assertion
 * validation the ACS runs, against a TEST-ONLY self-signed IdP certificate
 * generated when the suite starts (CN=test-idp.example.invalid; no private
 * key in the repository). Fixtures are signed with xml-crypto, the same
 * library family the product verifies with — the way a real IdP signs.
 */
const keyDir = mkdtempSync(join(tmpdir(), 'saml-sso-test-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test-idp.example.invalid', '-keyout', join(keyDir, 'k.pem'), '-out', join(keyDir, 'c.pem')], { stdio: 'ignore' });
const TEST_CERT = readFileSync(join(keyDir, 'c.pem'), 'utf8').trim();
const TEST_KEY = readFileSync(join(keyDir, 'k.pem'), 'utf8').trim();
rmSync(keyDir, { recursive: true, force: true });

const SP_ENTITY = 'https://sp.example.invalid/api/v1/auth/sso/saml';
const SP_ACS = 'https://sp.example.invalid/api/v1/auth/sso/saml/acs';
const SP_SLO = 'https://sp.example.invalid/api/v1/auth/sso/saml/slo';
const IDP_ENTITY = 'https://idp.example.invalid/metadata';

interface FixtureOpts {
  email?: string; audience?: string; notOnOrAfter?: Date;
  signAssertion?: boolean; signResponse?: boolean;
  groups?: string[]; inResponseTo?: string; destination?: string; recipient?: string;
}

function signElement(xml: string, localName: string): string {
  const signer = new SignedXml({
    privateKey: TEST_KEY, publicCert: TEST_CERT,
    signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
    canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#',
  });
  signer.addReference({
    xpath: `//*[local-name(.)='${localName}']`,
    transforms: [
      'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
      'http://www.w3.org/2001/10/xml-exc-c14n#',
    ],
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
  });
  signer.computeSignature(xml, {
    location: { reference: `//*[local-name(.)='${localName}']`, action: 'prepend' },
  });
  return signer.getSignedXml();
}

function signedResponse(o: FixtureOpts = {}): string {
  const now = new Date();
  const instant = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const nb = new Date(now.getTime() - 5 * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const noa = (o.notOnOrAfter ?? new Date(now.getTime() + 5 * 60_000)).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const irt = o.inResponseTo ?? '_req-test';
  const email = o.email ?? 'saml.user@example.invalid';
  const audience = o.audience ?? SP_ENTITY;
  const groupValues = (o.groups ?? ['Engineering', 'PMO']).map((g) => `<saml:AttributeValue>${g}</saml:AttributeValue>`).join('');
  let xml = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_resp-1" Version="2.0" IssueInstant="${instant}" InResponseTo="${irt}" Destination="${o.destination ?? SP_ACS}"><saml:Issuer>${IDP_ENTITY}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status><saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_assert-1" Version="2.0" IssueInstant="${instant}"><saml:Issuer>${IDP_ENTITY}</saml:Issuer><saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${email}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${noa}" Recipient="${o.recipient ?? SP_ACS}" InResponseTo="${irt}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${nb}" NotOnOrAfter="${noa}"><saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="${instant}" SessionIndex="_sess-1"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement><saml:AttributeStatement><saml:Attribute Name="email" FriendlyName="mail"><saml:AttributeValue>${email}</saml:AttributeValue></saml:Attribute><saml:Attribute Name="displayName"><saml:AttributeValue>SAML User</saml:AttributeValue></saml:Attribute><saml:Attribute Name="groups">${groupValues}</saml:Attribute></saml:AttributeStatement></saml:Assertion></samlp:Response>`;
  if (o.signAssertion !== false) xml = signElement(xml, 'Assertion');
  if (o.signResponse) xml = signElement(xml, 'Response');
  return xml;
}

const verify = (xml: string, requireSignedAssertion = true) => verifySamlResponse({
  xml, expectedIssuer: IDP_ENTITY, expectedAudience: SP_ENTITY, acsUrl: SP_ACS,
  certificatePem: TEST_CERT, requireSignedAssertion,
});

describe('SAML 2.0 assertion validation (9632, node-saml)', () => {
  it('accepts a valid signed assertion and reads attributes and groups', async () => {
    const a = await verify(signedResponse());
    expect(a.nameId).toBe('saml.user@example.invalid');
    expect(a.attributes.email).toBe('saml.user@example.invalid');
    expect(a.attributes.mail).toBe('saml.user@example.invalid');
    expect(a.attributes.displayName).toBe('SAML User');
    expect(a.attributesAll.groups).toEqual(['Engineering', 'PMO']);
    expect(a.inResponseTo).toBe('_req-test');
    expect(a.assertionId).toBe('_assert-1');
    expect(a.sessionIndex).toBe('_sess-1');
  });

  it('accepts a signed Response with an unsigned assertion only when signed assertions are not required', async () => {
    const xml = signedResponse({ signAssertion: false, signResponse: true });
    await expect(verify(xml, false)).resolves.toMatchObject({ nameId: 'saml.user@example.invalid' });
    await expect(verify(xml, true)).rejects.toThrow(/signature/);
  });

  it('rejects an unsigned assertion and an unsigned Response in both modes', async () => {
    const xml = signedResponse({ signAssertion: false });
    await expect(verify(xml, true)).rejects.toThrow(/signature/);
    await expect(verify(xml, false)).rejects.toThrow(/signature/);
  });

  it('rejects XXE / DOCTYPE and a second (wrapping) assertion', async () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE samlp:Response [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>`
      + signedResponse().replace('saml.user@example.invalid', '&xxe;');
    await expect(verify(xxe)).rejects.toThrow();
    const signed = signedResponse();
    const assertion = signed.slice(signed.indexOf('<saml:Assertion'), signed.indexOf('</saml:Assertion>') + '</saml:Assertion>'.length);
    const wrapped = signed.replace('</samlp:Response>', `${assertion.replace('_assert-1', '_assert-2')}</samlp:Response>`);
    await expect(verify(wrapped)).rejects.toThrow(/Exactly one Assertion|signature|multiple/);
  });

  it('rejects an assertion tampered with after signing', async () => {
    const tampered = signedResponse().replaceAll('saml.user@example.invalid', 'attacker@example.invalid');
    await expect(verify(tampered)).rejects.toThrow(/signature/);
  });

  it('rejects an expired assertion', async () => {
    await expect(verify(signedResponse({ notOnOrAfter: new Date(Date.now() - 60 * 60_000) })))
      .rejects.toThrow(/expired|not yet valid|conditions/);
  });

  it('rejects the wrong audience, destination and recipient', async () => {
    await expect(verify(signedResponse({ audience: 'https://other.example.invalid' })))
      .rejects.toThrow(/Audience|signature/);
    await expect(verify(signedResponse({ destination: 'https://other.example.invalid/acs' })))
      .rejects.toThrow(/Destination/);
    await expect(verify(signedResponse({ recipient: 'https://other.example.invalid/acs' })))
      .rejects.toThrow(/Recipient/);
  });

  it('maps IdP groups through the configured mapping, dropping unmapped groups', () => {
    expect(mapSamlGroups(['Engineering', 'PMO', 'Guests'], [
      { idp_group: 'Engineering', local_group: 'Site Engineers' },
      { idp_group: 'PMO', local_group: 'PMO Team' },
    ])).toEqual(['Site Engineers', 'PMO Team']);
    expect(mapSamlGroups(['Engineering'], [])).toEqual(['Engineering']);
  });

  it('parses IdP metadata XML (entity, SSO/SLO URLs, signing certificate)', () => {
    const certB64 = TEST_CERT.replace('-----BEGIN CERTIFICATE-----', '').replace('-----END CERTIFICATE-----', '').replace(/\s+/g, '');
    const xml = `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="${IDP_ENTITY}"><md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><md:KeyDescriptor use="signing"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certB64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor><md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat><md:SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="https://idp.example.invalid/slo"/><md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.example.invalid/sso"/></md:IDPSSODescriptor></md:EntityDescriptor>`;
    const meta = parseIdpMetadata(xml);
    expect(meta.entityId).toBe(IDP_ENTITY);
    expect(meta.ssoUrl).toBe('https://idp.example.invalid/sso');
    expect(meta.sloUrl).toBe('https://idp.example.invalid/slo');
    expect(meta.certificatePem).toContain('BEGIN CERTIFICATE');
    expect(meta.nameIdFormats).toEqual(['urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress']);
    expect(() => parseIdpMetadata('<!DOCTYPE x><md:EntityDescriptor/>')).toThrow();
  });

  it('generates SP metadata with the ACS and SLO doors', () => {
    const xml = buildSpMetadata(SP_ENTITY, SP_ACS,
      'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', true, SP_SLO);
    expect(xml).toContain(`entityID="${SP_ENTITY}"`);
    expect(xml).toContain(`Location="${SP_ACS}"`);
    expect(xml).toContain('WantAssertionsSigned="true"');
    expect(xml).toContain(SP_SLO);
  });

  it('builds the HTTP-Redirect AuthnRequest through the library', async () => {
    const url = await buildAuthnRedirectUrl({
      idpSsoUrl: 'https://idp.example.invalid/sso', requestId: '_req-9', spEntityId: SP_ENTITY,
      acsUrl: SP_ACS, nameIdFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', relayState: '/',
    });
    const enc = new URL(url).searchParams.get('SAMLRequest') ?? '';
    const xml = inflateRawSync(Buffer.from(enc, 'base64')).toString('utf8');
    expect(xml).toContain('ID="_req-9"');
    expect(xml).toContain(`AssertionConsumerServiceURL="${SP_ACS}"`);
    expect(new URL(url).searchParams.get('RelayState')).toBe('/');
  });

  it('builds the SP-initiated HTTP-Redirect LogoutRequest through the library', async () => {
    const url = await buildSamlLogoutRedirectUrl({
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

  it('verifies a signed IdP LogoutRequest and rejects an unsigned one', async () => {
    const instant = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const unsigned = `<samlp:LogoutRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_lo-1" Version="2.0" IssueInstant="${instant}" Destination="${SP_SLO}"><saml:Issuer>${IDP_ENTITY}</saml:Issuer><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">saml.user@example.invalid</saml:NameID><samlp:SessionIndex>_sess-1</samlp:SessionIndex></samlp:LogoutRequest>`;
    await expect(verifySamlLogoutRequest({
      xml: unsigned, expectedIssuer: IDP_ENTITY, sloUrl: SP_SLO, certificatePem: TEST_CERT,
    })).rejects.toThrow();
    const signed = signElement(unsigned, 'LogoutRequest');
    const req = await verifySamlLogoutRequest({
      xml: signed, expectedIssuer: IDP_ENTITY, sloUrl: SP_SLO, certificatePem: TEST_CERT,
    });
    expect(req).toEqual({ requestId: '_lo-1', nameId: 'saml.user@example.invalid', sessionIndex: '_sess-1' });
    const tampered = signed.replace('saml.user@example.invalid', 'attacker@example.invalid');
    await expect(verifySamlLogoutRequest({
      xml: tampered, expectedIssuer: IDP_ENTITY, sloUrl: SP_SLO, certificatePem: TEST_CERT,
    })).rejects.toThrow();
  });
});
