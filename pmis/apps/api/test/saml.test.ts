import { execFileSync } from 'node:child_process';
import { createHash, createSign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, delegate, loggedIn, makeAdmin, makeUser, startApp, superDb, Api } from './helpers';
import { canonicalizeExclusive, parseXml, verifySamlResponse, withoutSignature, type XmlElement } from '../src/auth/saml-xml';

/**
 * FT-03 (migration 4264): SAML 2.0 single sign-on.
 *
 * The IdP below is TEST-ONLY: a self-signed certificate generated when the suite starts (CN=test-idp.example.invalid).
 * Its private key signs the fixtures and is never written to the repository; the certificate is the IdP row's stored certificate. Interoperability against a real IdP (Okta, Azure AD) is the documented follow-up: the suite proves the
 * round-trip (digest + signature + conditions + replay) through the same code the ACS runs, and pins the
 * canonicalizer against a hand-computed case.
 */
// The IdP key pair is generated when the suite starts (openssl, self-signed, CN=test-idp.example.invalid): no private key is stored in the repository.
const keyDir = mkdtempSync(join(tmpdir(), 'saml-test-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test-idp.example.invalid', '-keyout', join(keyDir, 'k.pem'), '-out', join(keyDir, 'c.pem')], { stdio: 'ignore' });
const TEST_CERT = readFileSync(join(keyDir, 'c.pem'), 'utf8').trim();
const TEST_KEY = readFileSync(join(keyDir, 'k.pem'), 'utf8').trim();
rmSync(keyDir, { recursive: true, force: true });

const SP_ENTITY = 'https://sp.example.invalid/metadata';
const SP_ACS = 'https://sp.example.invalid/api/v1/auth/saml/acs';
const IDP_ENTITY = 'https://idp.example.invalid/metadata';

let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

function elByLocal(root: XmlElement, local: string): XmlElement {
  const found = root.nodes.find((n): n is XmlElement => typeof n !== 'string' && n.local === local);
  if (!found) throw new Error(`no <${local}> in fixture`);
  return found;
}

interface FixtureOpts {
  issuer?: string;
  audience?: string;
  acsUrl?: string;
  email: string;
  first?: string;
  last?: string;
  nameId?: string;
  notBefore?: Date;
  notOnOrAfter?: Date;
  responseId?: string;
  assertionId?: string;
  sign?: boolean;
  inResponseTo?: string;
  dropRecipient?: boolean;
  dropConfNotOnOrAfter?: boolean;
  dropDestination?: boolean;
  extraAudience?: string;
}

/** A signed Response for the test IdP (two passes: digest, then signature over the SignedInfo). */
function signedResponse(o: FixtureOpts): string {
  const now = new Date();
  const instant = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const nb = (o.notBefore ?? new Date(now.getTime() - 5 * 60_000)).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const noa = (o.notOnOrAfter ?? new Date(now.getTime() + 5 * 60_000)).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const irt = o.inResponseTo ?? '_req-test';
  const respId = o.responseId ?? '_resp-test-1';
  const assertId = o.assertionId ?? '_assert-test-1';
  const issuer = o.issuer ?? IDP_ENTITY;
  const audience = o.audience ?? SP_ENTITY;
  const acsUrl = o.acsUrl ?? SP_ACS;
  const nameId = o.nameId ?? o.email;
  const certB64 = TEST_CERT.replace('-----BEGIN CERTIFICATE-----', '').replace('-----END CERTIFICATE-----', '').replace(/\s+/g, '');
  const build = (digest: string, sig: string): string =>
    `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" ID="${respId}" Version="2.0" IssueInstant="${instant}" InResponseTo="${irt}"${o.dropDestination ? '' : ` Destination="${acsUrl}"`}><saml:Issuer>${issuer}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status><saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" ID="${assertId}" Version="2.0" IssueInstant="${instant}"><saml:Issuer>${issuer}</saml:Issuer><ds:Signature><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/><ds:Reference URI="#${assertId}"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/><ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/></ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue>${digest}</ds:DigestValue></ds:Reference></ds:SignedInfo><ds:SignatureValue>${sig}</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certB64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></ds:Signature><saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${nameId}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData${o.dropConfNotOnOrAfter ? '' : ` NotOnOrAfter="${noa}"`}${o.dropRecipient ? '' : ` Recipient="${acsUrl}"`} InResponseTo="${irt}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${nb}" NotOnOrAfter="${noa}"><saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience>${o.extraAudience ? `<saml:Audience>${o.extraAudience}</saml:Audience>` : ''}</saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="${instant}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement><saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>${o.email}</saml:AttributeValue></saml:Attribute><saml:Attribute Name="firstName"><saml:AttributeValue>${o.first ?? 'Test'}</saml:AttributeValue></saml:Attribute><saml:Attribute Name="lastName"><saml:AttributeValue>${o.last ?? 'User'}</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion></samlp:Response>`;
  const placeholder = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
  const doc = parseXml(build(placeholder, placeholder));
  const assertion = elByLocal(doc, 'Assertion');
  const digest = createHash('sha256').update(canonicalizeExclusive(withoutSignature(assertion)), 'utf8').digest('base64');
  if (o.sign === false) return build(digest, placeholder);
  const doc2 = parseXml(build(digest, placeholder));
  const sigEl = elByLocal(elByLocal(doc2, 'Assertion'), 'Signature');
  const signedInfo = elByLocal(sigEl, 'SignedInfo');
  const sig = createSign('RSA-SHA256').update(canonicalizeExclusive(signedInfo), 'utf8').sign(TEST_KEY, 'base64');
  return build(digest, sig);
}

const idpBody = (tag: string, over: Record<string, unknown> = {}) => ({
  entity_id: `https://idp.example.invalid/${tag}/metadata`, label: 'Test IdP', sso_url: `https://idp.example.invalid/${tag}/sso`, slo_url: '', certificate: TEST_CERT,
  nameid_format: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', email_attribute: 'email',
  first_name_attribute: 'firstName', last_name_attribute: 'lastName', jit_provision: false,
  enforce_sso: false, allowed_domains: [] as string[], enabled: true, reason: 'saml test', ...over,
});

/** The admin API with an SP row and one IdP; returns the IdP id and the admin client. */
async function setupSaml(tag: string): Promise<{ idpId: string; admin: Api; entity: string; sso: string }> {
  const { api } = await adminApi(app, db);
  const sp = await api.call('put', '/settings/integrations/saml/sp', { entity_id: SP_ENTITY, acs_url: SP_ACS, enabled: true, reason: 'saml test' }, { 'If-Match': '*' });
  expect(sp.status).toBe(200);
  const body = idpBody(tag);
  const idp = await api.call('put', '/settings/integrations/saml/idps/new', body, { 'If-Match': '*' });
  expect(idp.status).toBe(200);
  return { idpId: (idp.body as Record<string, unknown>).id as string, admin: api, entity: body.entity_id, sso: body.sso_url };
}

/** The two things an existing account needs before an assertion may link it: the IdP trusts its email domain, and an admin allowed that account. */
async function allowLink(admin: Api, idpId: string, tag: string, user: { id: string; email: string }): Promise<void> {
  const list = await admin.call('get', '/settings/integrations/saml');
  const item = idpOf(list.body, idpId);
  const dom = user.email.split('@')[1]!;
  const saved = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, idpBody(tag, { allowed_domains: [dom] }), { 'If-Match': `"${item.version}"` });
  expect(saved.status).toBe(200);
  expect((saved.body as Record<string, unknown>).allowed_domains).toEqual([dom.toLowerCase()]);
  const ok = await admin.call('put', `/settings/integrations/saml/users/${user.id}/link`, { allowed: true, reason: 'saml test' });
  expect(ok.status).toBe(200);
}

function idpOf(listBody: unknown, idpId: string): Record<string, unknown> {
  const items = (listBody as { items: Record<string, unknown>[] }).items;
  const item = items.find((x) => x.id === idpId);
  if (!item) throw new Error('the test IdP is not in the list');
  return item;
}

/** The browser cookie the login redirect set for each AuthnRequest ID (the ACS requires it back: login CSRF). */
const requestCookies = new Map<string, string>();

/** The AuthnRequest ID the login redirect issues for this IdP (read from the redirect, as the IdP would echo it). */
async function reqId(idpId: string): Promise<string> {
  const login = await request(app.getHttpServer()).get(`/api/v1/auth/saml/login/${idpId}`).redirects(0);
  const enc = new URL(String(login.headers.location)).searchParams.get('SAMLRequest') ?? '';
  const m = /ID="([^"]+)"/.exec(inflateRawSync(Buffer.from(enc, 'base64')).toString('utf8'));
  if (!m) throw new Error('no request id in the login redirect');
  const set = login.headers['set-cookie'] as unknown;
  const cookie = (Array.isArray(set) ? (set as string[]) : []).find((c) => c.startsWith('pmis_saml_request='));
  if (!cookie) throw new Error('no request cookie in the login redirect');
  requestCookies.set(m[1]!, cookie.split(';')[0]!);
  return m[1]!;
}

async function postAcs(xml: string, relay: string, cookie?: string): Promise<request.Response> {
  const irt = /InResponseTo="([^"]+)"/.exec(xml)?.[1] ?? '';
  const send = cookie === undefined ? requestCookies.get(irt) : cookie;
  const r = request(app.getHttpServer()).post('/api/v1/auth/saml/acs').type('form').redirects(0);
  if (send) r.set('Cookie', send);
  return r.send({ SAMLResponse: Buffer.from(xml, 'utf8').toString('base64'), RelayState: relay });
}

function sessionCookie(res: request.Response): string | undefined {
  const set = res.headers['set-cookie'] as unknown;
  const list = Array.isArray(set) ? set : [];
  return (list as string[]).find((c) => c.startsWith('sham_session=') || c.startsWith('pmis_session='));
}

describe('SAML XML (4264)', () => {
  it('exclusive canonicalization matches the hand-computed form', () => {
    const doc = parseXml('<b xmlns="urn:x" xmlns:a="urn:a" b="2" a:x="1" xmlns:c="urn:c"><a:y xmlns:a="urn:a">t &amp; u</a:y></b>');
    // The unused xmlns:c is dropped; attributes sort with the unqualified one first; the default namespace first.
    expect(canonicalizeExclusive(doc)).toBe('<b xmlns="urn:x" xmlns:a="urn:a" b="2" a:x="1"><a:y>t &amp; u</a:y></b>');
    const plain = parseXml('<r><c a="1"/></r>');
    expect(canonicalizeExclusive(plain)).toBe('<r><c a="1"></c></r>');
  });

  it('a signature that covers a wrapped copy of the assertion, not the one that is read, is refused (signature wrapping)', () => {
    const good = signedResponse({ email: 'victim@example.invalid' });
    const verifyOf = (xml: string) => verifySamlResponse({ xml, expectedIssuer: IDP_ENTITY, expectedAudience: SP_ENTITY, acsUrl: SP_ACS, certificatePem: TEST_CERT });
    expect(verifyOf(good).nameId).toBe('victim@example.invalid');
    const sigMatch = /<ds:Signature[\s\S]*?<\/ds:Signature>/.exec(good);
    const asrMatch = /<saml:Assertion[\s\S]*<\/saml:Assertion>/.exec(good);
    expect(sigMatch).not.toBeNull();
    expect(asrMatch).not.toBeNull();
    const signedAssertion = asrMatch![0];
    const bare = signedAssertion.replace(sigMatch![0], '');
    const forged = bare.replace('_assert-test-1', '_assert-forged').replace('victim@example.invalid', 'admin@example.invalid');
    const evil = good.replace(signedAssertion, `<samlp:Extensions>${bare}</samlp:Extensions>${forged}${sigMatch![0]}`);
    expect(evil).not.toBe(good);
    expect(() => verifyOf(evil)).toThrow();
  });

  it('a duplicated ID and a Response Destination that is missing or not this ACS are refused', () => {
    const good = signedResponse({ email: 'victim@example.invalid' });
    const verifyOf = (xml: string) => verifySamlResponse({ xml, expectedIssuer: IDP_ENTITY, expectedAudience: SP_ENTITY, acsUrl: SP_ACS, certificatePem: TEST_CERT });
    expect(() => verifyOf(good.replace('<saml:Issuer', '<saml:Issuer ID="_assert-test-1"'))).toThrow();
    expect(() => verifyOf(good.replace(`Destination="${SP_ACS}"`, 'Destination="https://evil.example.invalid/acs"'))).toThrow();
    expect(() => verifyOf(signedResponse({ email: 'victim@example.invalid', dropDestination: true }))).toThrow();
  });

  it('every Audience value must be this service provider, not only the first', () => {
    const verifyOf = (xml: string) => verifySamlResponse({ xml, expectedIssuer: IDP_ENTITY, expectedAudience: SP_ENTITY, acsUrl: SP_ACS, certificatePem: TEST_CERT });
    expect(verifyOf(signedResponse({ email: 'victim@example.invalid', extraAudience: SP_ENTITY })).nameId).toBe('victim@example.invalid');
    expect(() => verifyOf(signedResponse({ email: 'victim@example.invalid', extraAudience: 'https://other.example.invalid/metadata' }))).toThrow();
  });

  it('the bearer SubjectConfirmationData must carry the ACS as Recipient and a NotOnOrAfter', () => {
    const good = signedResponse({ email: 'victim@example.invalid' });
    const verifyOf = (xml: string) => verifySamlResponse({ xml, expectedIssuer: IDP_ENTITY, expectedAudience: SP_ENTITY, acsUrl: SP_ACS, certificatePem: TEST_CERT });
    expect(verifyOf(good).nameId).toBe('victim@example.invalid');
    // each variant is signed afresh by the fixture, so only the missing field can make it fail
    expect(() => verifyOf(signedResponse({ email: 'victim@example.invalid', dropRecipient: true }))).toThrow();
    expect(() => verifyOf(signedResponse({ email: 'victim@example.invalid', dropConfNotOnOrAfter: true }))).toThrow();
  });

  it('the parser refuses a DOCTYPE and a mismatched close tag', () => {
    expect(() => parseXml('<!DOCTYPE foo><a/>')).toThrow();
    expect(() => parseXml('<a><b></a></b>')).toThrow();
    expect(() => parseXml('<a>&nope;</a>')).toThrow();
  });
});

describe('SAML SSO (4264)', () => {
  it('admin configures the SP and an IdP; a non-admin is refused; metadata and login redirect follow', async () => {
    const { idpId, admin, sso } = await setupSaml('meta');
    const user = await makeUser(db, { assigned: false });
    const api = await loggedIn(app, user);
    expect((await api.call('get', '/settings/integrations/saml')).status).toBe(403);
    expect((await api.call('put', '/settings/integrations/saml/sp', { entity_id: SP_ENTITY, acs_url: SP_ACS, enabled: true, reason: 'x' }, { 'If-Match': '*' })).status).toBe(403);

    const list = await admin.call('get', '/settings/integrations/saml');
    expect(list.status).toBe(200);
    expect((list.body.items as Record<string, unknown>[]).some((x) => x.id === idpId)).toBe(true);
    expect((list.body.sp as Record<string, unknown>).entity_id).toBe(SP_ENTITY);

    const meta = await request(app.getHttpServer()).get('/api/v1/auth/saml/metadata');
    expect(meta.status).toBe(200);
    expect(meta.text).toContain(SP_ENTITY);
    expect(meta.text).toContain(SP_ACS);

    const providers = await request(app.getHttpServer()).get('/api/v1/auth/saml/providers');
    expect(providers.status).toBe(200);
    expect((providers.body.items as Record<string, unknown>[])[0]!.label).toBe('Test IdP');

    const login = await request(app.getHttpServer()).get(`/api/v1/auth/saml/login/${idpId}`).redirects(0);
    expect(login.status).toBe(302);
    expect(login.headers.location as string).toContain(sso);
    expect(login.headers.location as string).toContain('SAMLRequest=');
    const setCookie = (login.headers['set-cookie'] as unknown as string[]).join(' ');
    expect(setCookie).toContain('pmis_saml_request=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=None');
    expect(setCookie).toContain('Secure');
  });

  it('a verified assertion signs the user in with a saml session; a replay is refused', async () => {
    const { idpId, entity, admin } = await setupSaml('happy');
    const user = await makeUser(db, { assigned: false });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [user.id]);
    await allowLink(admin, idpId, 'happy', user);
    const xml = signedResponse({ email: user.email, issuer: entity , inResponseTo: await reqId(idpId) });
    const res = await postAcs(xml, `idp:${idpId}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/');
    const cookie = sessionCookie(res);
    expect(cookie).toBeDefined();
    const session = await request(app.getHttpServer()).get('/api/v1/auth/session').set('Cookie', cookie!);
    expect(session.status).toBe(200);
    expect(session.body.auth_method).toBe('saml');
    expect(session.body.user.id).toBe(user.id);

    const replay = await postAcs(xml, `idp:${idpId}`);
    expect(replay.status).toBe(401);
  });

  it('a valid Response posted without the login browser cookie is refused (login CSRF), with it accepted', async () => {
    const { idpId, entity, admin } = await setupSaml('csrf');
    const user = await makeUser(db, { assigned: false });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [user.id]);
    await allowLink(admin, idpId, 'csrf', user);
    const xml = signedResponse({ email: user.email, issuer: entity, responseId: '_resp-csrf-1', assertionId: '_assert-csrf-1', inResponseTo: await reqId(idpId) });
    expect((await postAcs(xml, `idp:${idpId}`, '')).status).toBe(401);
    expect((await postAcs(xml, `idp:${idpId}`, 'pmis_saml_request=' + '0'.repeat(64))).status).toBe(401);
    // the refused posts did not consume the assertion: the browser that started the login still signs in
    expect((await postAcs(xml, `idp:${idpId}`)).status).toBe(302);
  });

  it('an unsigned, expired, wrong-issuer or tampered assertion is the same 401', async () => {
    const { idpId, entity } = await setupSaml('reject');
    const user = await makeUser(db, { assigned: false });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [user.id]);
    const good = signedResponse({ email: user.email, issuer: entity , inResponseTo: await reqId(idpId) });
    expect((await postAcs(signedResponse({ email: user.email, issuer: entity, sign: false , inResponseTo: await reqId(idpId) }), `idp:${idpId}`)).status).toBe(401);
    expect((await postAcs(signedResponse({ email: user.email, issuer: entity, notOnOrAfter: new Date(Date.now() - 60_000) , inResponseTo: await reqId(idpId) }), `idp:${idpId}`)).status).toBe(401);
    expect((await postAcs(signedResponse({ email: user.email, issuer: 'https://other.example.invalid/metadata' , inResponseTo: await reqId(idpId) }), `idp:${idpId}`)).status).toBe(401);
    expect((await postAcs(good.replace('Test', 'Mallory'), `idp:${idpId}`)).status).toBe(401);
    expect((await postAcs(good, 'idp:00000000-0000-0000-0000-000000000000')).status).toBe(401);
  });

  it('a Response that answers no request of ours (unsolicited, forged id, or a request of another IdP) is the same 401', async () => {
    const { idpId, entity, admin } = await setupSaml('irt');
    const other = await setupSaml('irt-other');
    const user = await makeUser(db, { assigned: false });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [user.id]);
    await allowLink(admin, idpId, 'irt', user);
    expect((await postAcs(signedResponse({ email: user.email, issuer: entity }), `idp:${idpId}`)).status).toBe(401); // a made-up request id
    expect((await postAcs(signedResponse({ email: user.email, issuer: entity, inResponseTo: await reqId(other.idpId) }), `idp:${idpId}`)).status).toBe(401); // issued for another IdP
    const ok = await postAcs(signedResponse({ email: user.email, issuer: entity, responseId: '_resp-irt-ok', assertionId: '_assert-irt-ok', inResponseTo: await reqId(idpId) }), `idp:${idpId}`);
    expect(ok.status).toBe(302);
  });

  it('an existing account is never linked by email alone: it needs the IdP domain list and the admin allow for that account', async () => {
    const { idpId, admin, entity } = await setupSaml('nolink');
    const user = await makeUser(db, { assigned: false });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [user.id]);
    const post = async (n: number) => postAcs(signedResponse({ email: user.email, issuer: entity, responseId: `_resp-nl-${n}`, assertionId: `_assert-nl-${n}`, inResponseTo: await reqId(idpId) }), `idp:${idpId}`);
    expect((await post(1)).status).toBe(401); // no domain list, no admin allow
    const dom = user.email.split('@')[1]!;
    const item = idpOf((await admin.call('get', '/settings/integrations/saml')).body, idpId);
    const saved = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, idpBody('nolink', { allowed_domains: [dom] }), { 'If-Match': `"${item.version}"` });
    expect(saved.status).toBe(200);
    expect((await post(2)).status).toBe(401); // the domain matches but the admin did not allow this account
    expect((await db.query('SELECT saml_idp_id FROM users WHERE id = $1', [user.id])).rows[0].saml_idp_id).toBeNull();
    expect((await admin.call('put', `/settings/integrations/saml/users/${user.id}/link`, { allowed: true, reason: 'saml test' })).status).toBe(200);
    const other = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, idpBody('nolink', { allowed_domains: ['other.example.invalid'] }), { 'If-Match': `"${(saved.body as Record<string, unknown>).version}"` });
    expect(other.status).toBe(200);
    expect((await post(3)).status).toBe(401); // the admin allowed it but the domain is not on the IdP list
    const back = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, idpBody('nolink', { allowed_domains: [dom] }), { 'If-Match': `"${(other.body as Record<string, unknown>).version}"` });
    expect(back.status).toBe(200);
    expect((await post(4)).status).toBe(302); // both hold: linked, and the allow is spent
    const row = (await db.query('SELECT saml_idp_id, saml_link_allowed FROM users WHERE id = $1', [user.id])).rows[0];
    expect(row).toMatchObject({ saml_idp_id: idpId, saml_link_allowed: false });
  });

  it('an update with an empty or missing certificate keeps the stored one; a create without one is refused', async () => {
    const { idpId, admin, entity } = await setupSaml('keepcert');
    const certOf = async () => String(idpOf((await admin.call('get', '/settings/integrations/saml')).body, idpId).cert_sha256);
    const before = await certOf();
    const item = idpOf((await admin.call('get', '/settings/integrations/saml')).body, idpId);
    const { certificate: _drop, ...noCert } = idpBody('keepcert', { label: 'Renamed IdP' });
    void _drop;
    const a = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, { ...noCert, certificate: '' }, { 'If-Match': `"${item.version}"` });
    expect(a.status).toBe(200);
    expect(await certOf()).toBe(before);
    const b = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, noCert, { 'If-Match': `"${(a.body as Record<string, unknown>).version}"` });
    expect(b.status).toBe(200);
    expect(await certOf()).toBe(before);
    expect(idpOf((await admin.call('get', '/settings/integrations/saml')).body, idpId).label).toBe('Renamed IdP');
    const created = await admin.call('put', '/settings/integrations/saml/idps/new', { ...noCert, entity_id: `${entity}-2`, certificate: '' }, { 'If-Match': '*' });
    expect(created.status).toBeGreaterThanOrEqual(400);
  });

  it('a domain list refuses a bad entry; the replay key is the assertion id alone; the ACS reads the body, not the query', async () => {
    const { idpId, admin, entity } = await setupSaml('replay');
    const bad = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, idpBody('replay', { allowed_domains: ['a@b.com'] }), { 'If-Match': '*' });
    expect(bad.status).toBe(422);
    const user = await makeUser(db, { assigned: false });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [user.id]);
    await allowLink(admin, idpId, 'replay', user);
    expect((await postAcs(signedResponse({ email: user.email, issuer: entity, responseId: '_resp-rp-1', assertionId: '_assert-rp', inResponseTo: await reqId(idpId) }), `idp:${idpId}`)).status).toBe(302);
    // the same assertion id inside a new Response wrapper is a replay
    expect((await postAcs(signedResponse({ email: user.email, issuer: entity, responseId: '_resp-rp-2', assertionId: '_assert-rp', inResponseTo: await reqId(idpId) }), `idp:${idpId}`)).status).toBe(401);
    // a SAMLResponse in the query string is not read
    const q = Buffer.from(signedResponse({ email: user.email, issuer: entity, responseId: '_resp-rp-3', assertionId: '_assert-rp-3', inResponseTo: await reqId(idpId) }), 'utf8').toString('base64');
    expect((await request(app.getHttpServer()).post(`/api/v1/auth/saml/acs?SAMLResponse=${encodeURIComponent(q)}`).redirects(0).type('form').send({ RelayState: `idp:${idpId}` })).status).toBe(401);
  });

  it('an unknown email is refused without JIT; with JIT it provisions a pending account', async () => {
    const { idpId, admin, entity } = await setupSaml('jit');
    const ghost = 'ghost.saml@example.invalid';
    expect((await postAcs(signedResponse({ email: ghost, issuer: entity , inResponseTo: await reqId(idpId) }), `idp:${idpId}`)).status).toBe(401);
    const list = await admin.call('get', '/settings/integrations/saml');
    const item = idpOf(list.body, idpId);
    const saved = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, idpBody('jit', { jit_provision: true, allowed_domains: ['example.invalid'] }), { 'If-Match': `"${item.version}"` });
    expect(saved.status).toBe(200);
    const res = await postAcs(signedResponse({ email: ghost, issuer: entity, responseId: '_resp-test-2', assertionId: '_assert-test-2' , inResponseTo: await reqId(idpId) }), `idp:${idpId}`);
    expect(res.status).toBe(302);
    const row = await db.query("SELECT status, saml_subject FROM users WHERE email = $1", [ghost]);
    expect(row.rows[0].status).toBe('pending_assignment');
    expect(row.rows[0].saml_subject).toBe(ghost);
  });

  it('enforcing SSO blocks the local password for the linked account, and lifting it lets it back in', async () => {
    const { idpId, admin, entity } = await setupSaml('enforce');
    const user = await makeUser(db, { assigned: false });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [user.id]);
    await allowLink(admin, idpId, 'enforce', user);
    const xml = signedResponse({ email: user.email, issuer: entity , inResponseTo: await reqId(idpId) });
    expect((await postAcs(xml, `idp:${idpId}`)).status).toBe(302);
    const list = await admin.call('get', '/settings/integrations/saml');
    const item = idpOf(list.body, idpId);
    const enforced = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, idpBody('enforce', { enforce_sso: true }), { 'If-Match': `"${item.version}"` });
    expect(enforced.status).toBe(200);
    const denied = await request(app.getHttpServer()).post('/api/v1/auth/local/login').send({ identifier: user.email, password: user.password });
    expect(denied.status).toBe(401);
    const lifted = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, idpBody('enforce', { enforce_sso: false }), { 'If-Match': `"${(enforced.body as Record<string, unknown>).version}"` });
    expect(lifted.status).toBe(200);
    const ok = await request(app.getHttpServer()).post('/api/v1/auth/local/login').send({ identifier: user.email, password: user.password });
    expect(ok.status).toBe(200);
  });
});

describe('SAML and OIDC hardening (9202, 9348)', () => {
  it('a delegate holding admin.settings edit is refused on every SAML administration door (P-H2)', async () => {
    const { idpId } = await setupSaml('delegate');
    const user = await makeUser(db);
    await delegate(db, user.id, [['admin.settings', 'edit']]);
    const api = await loggedIn(app, user);
    const sp = await api.call('put', '/settings/integrations/saml/sp', { entity_id: SP_ENTITY, acs_url: SP_ACS, enabled: true, reason: 'delegate try' }, { 'If-Match': '*' });
    const idp = await api.call('put', '/settings/integrations/saml/idps/new', idpBody('delegate'), { 'If-Match': '*' });
    const link = await api.call('put', `/settings/integrations/saml/users/${user.id}/link`, { allowed: true, reason: 'delegate try' });
    const del = await api.call('delete', `/settings/integrations/saml/idps/${idpId}`, { reason: 'delegate try' });
    for (const r of [sp, idp, link, del]) expect(r.status, JSON.stringify(r.body)).toBe(403);
  });

  it('a System Admin without a fresh step-up is asked for one on every SAML administration door (P-H2)', async () => {
    const { idpId } = await setupSaml('stepup');
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const sp = await api.call('put', '/settings/integrations/saml/sp', { entity_id: SP_ENTITY, acs_url: SP_ACS, enabled: true, reason: 'stepup try' }, { 'If-Match': '*' });
    const idp = await api.call('put', '/settings/integrations/saml/idps/new', idpBody('stepup'), { 'If-Match': '*' });
    const link = await api.call('put', `/settings/integrations/saml/users/${admin.id}/link`, { allowed: true, reason: 'stepup try' });
    const del = await api.call('delete', `/settings/integrations/saml/idps/${idpId}`, { reason: 'stepup try' });
    for (const r of [sp, idp, link, del]) {
      expect(r.status, JSON.stringify(r.body)).toBe(401);
      expect((r.body as Record<string, unknown>).code).toBe('step_up_required');
    }
  });

  it('an account of a System Admin never links to an identity provider (P-H2)', async () => {
    await setupSaml('sysadmin-link');
    const { admin: target, api } = await adminApi(app, db);
    const res = await api.call('put', `/settings/integrations/saml/users/${target.id}/link`, { allowed: true, reason: 'saml test' });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect((res.body as Record<string, unknown>).code).toBe('action_forbidden');
  });

  it('the public provider list carries no entity id (P-L2)', async () => {
    await setupSaml('public');
    const providers = await request(app.getHttpServer()).get('/api/v1/auth/saml/providers');
    expect(providers.status).toBe(200);
    const items = providers.body.items as Record<string, unknown>[];
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(['id', 'label']);
    }
  });

  it('the XML parser refuses a value whose unknown entity hides behind a valid one (P-L2)', () => {
    expect(() => parseXml('<a b="&amp;&madeup;"/>')).toThrow(/Unknown entity/);
    expect(() => parseXml('<a b="&amp;fine">x &amp; y</a>')).not.toThrow();
  });
});
