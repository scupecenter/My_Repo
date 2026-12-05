import { createHash, createSign } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, loggedIn, makeUser, startApp, superDb, Api } from './helpers';
import { canonicalizeExclusive, parseXml, verifySamlResponse, withoutSignature, type XmlElement } from '../src/auth/saml-xml';

/**
 * FT-03 (migration 4264): SAML 2.0 single sign-on.
 *
 * The IdP below is TEST-ONLY: a self-signed certificate generated for this suite (CN=test-idp.example.invalid).
 * Its private key signs the fixtures; the certificate is the IdP row's stored certificate. Nothing here is a real
 * credential. Interoperability against a real IdP (Okta, Azure AD) is the documented follow-up: the suite proves the
 * round-trip (digest + signature + conditions + replay) through the same code the ACS runs, and pins the
 * canonicalizer against a hand-computed case.
 */
const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIDJzCCAg+gAwIBAgIURqCp6DCo8+Djph2xmIVcZoGxT34wDQYJKoZIhvcNAQEL
BQAwIzEhMB8GA1UEAwwYdGVzdC1pZHAuZXhhbXBsZS5pbnZhbGlkMB4XDTI2MTIw
NTEzMjQyOVoXDTM2MTIwMjEzMjQyOVowIzEhMB8GA1UEAwwYdGVzdC1pZHAuZXhh
bXBsZS5pbnZhbGlkMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAq29f
0VmixOavFlZeLtmK0Bxxfi9CE82Aj+KsUJnn4KYKn5oU+R8ykNv1QQejCCWtMXS0
/5Aa9u1hQLtwXm+9t3jkbgnR2gIbJ1XGuyZZ6mTvdpanHTNoWdhiQGmI8duas1s0
kIL4jUuegSX2BhhvgBkp7PnGMqryES9sjeuoytchahJK3Z5SUCqMvcldy6acR5up
2Wo6YQW9aP3lsBVQl30Au3apVzHekaEHVP89Nnb8d/md4Oy42xqHnfcq5rDP/4fr
HeVXD61AvUcchYd7S6jpOyfMvupvXsll19xn6ORXgKQgJWXs8l3Ow6RgVe/g5eRk
7Z+Qksy1RSOGlbpCHwIDAQABo1MwUTAdBgNVHQ4EFgQU+JkKtgqedoMxzsJ0nQMk
Wezc7FYwHwYDVR0jBBgwFoAU+JkKtgqedoMxzsJ0nQMkWezc7FYwDwYDVR0TAQH/
BAUwAwEB/zANBgkqhkiG9w0BAQsFAAOCAQEAjmRqU0Gr1lR1meOdg5L6eyLdsC+e
lLuUpttijUGlqiL7kBbEn6egye4k4W43NAYuNJN99gyrLBpHFNcIxmYdMWgchdz5
m369kwqlHZsmwXZ27U9PJ2zTWJgs0IIshHCfJL5kL6FDBJfr2ooN1G117EW1Aoip
cwZqYAJ3ZCQnRfDNs/RMM7LLqqUfJ5xoRLCHYslkB18/KQRBnftQoYMzyC3SKL9F
es2R02dJbi5q246gEGEO3EjWEKx5xKwsBuko0EcRtnqrlbCsABNhWBO4BKMWyKvt
a2DMJ0ylBWpQVE76Ze4gIFxDuZZtzZyjkCVG8YmuFXSuP1JHHfBHnKvj8g==
-----END CERTIFICATE-----`;
const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQCrb1/RWaLE5q8W
Vl4u2YrQHHF+L0ITzYCP4qxQmefgpgqfmhT5HzKQ2/VBB6MIJa0xdLT/kBr27WFA
u3Beb723eORuCdHaAhsnVca7JlnqZO92lqcdM2hZ2GJAaYjx25qzWzSQgviNS56B
JfYGGG+AGSns+cYyqvIRL2yN66jK1yFqEkrdnlJQKoy9yV3LppxHm6nZajphBb1o
/eWwFVCXfQC7dqlXMd6RoQdU/z02dvx3+Z3g7LjbGoed9yrmsM//h+sd5VcPrUC9
RxyFh3tLqOk7J8y+6m9eyWXX3Gfo5FeApCAlZezyXc7DpGBV7+Dl5GTtn5CSzLVF
I4aVukIfAgMBAAECggEAFLHGmsfGZsdutkm/EnUPP9eseZjXJ1B6JvmsEbS/xstf
DUIf1azG7AapVewdPuQGwqlob1COzg+nWurlgc4yVB4DUScyo62iZ9P/v+K9cuve
nkL0XF7dcg8Kro+EHlIDRt2z0YgF3KSWtyyvxK+Zchis33Q3+9t333belJ6Fyyph
5QJyV9Lycv3EHaJyP6Fu76nG0roDo6kPs9lbZdMPvpmcr5FRyN+bR7IdvX7qxMyo
ANZXoHrPQjNbWdl94g+5Z9zbG3LbxLvEifbrAF6djUjzzSXcbsk/1rqNd06Ce7vA
8c+P3Vq6o/fr9+l5vf1tupkgUT8uzzbdj2l0fnxZTQKBgQDlSDTpGYjVODNN9NeQ
RXRUYrXMFpueJ72dX3OjQACve/GCE8rNY9VV2VmO6n+7UYxzGIBqbMXf+FKtbZjV
BtB5/A/ueYMleKmleKHUGELIuyl/UFZs1F8HD/CFWihMyCpMiyBwCLxQ+YlfskB1
ivpSJwR6ca6e9eOT8dyc4ZizvQKBgQC/aYNxpUd9u2UeLOPDPgNXawf9VpIFkbwf
H5HHzQdWlC9irg6Fq0YX4kYu966ekX8KOPtMI4v2XsnlCI4xWDISQXXwPRf9/W+B
WKEAdg+Xz9ip0XsMVSsECbcJ+C3Q8Q3ETOUoybj5hvXzCj8AP4c0iai4FU2EQKYI
90dpgNi9CwKBgQDQFaYfX1M131mAiJMSllYrN6KyZFo7QOnvZ291W2LD4IKggQHv
QYmd7jI/aEcgY7RJyJTTAYDb8WxnhS3NN/AApWh4D8OcQFQGnuKPsKz7rBDPQMQO
5PaRXD/3Zololcj9ys5XnzX5b17jgMzLYKQp5stDrOTD03kFDd4gawXBKQKBgFek
wILw4uM3Qv2mIEPtySnl4Cqn0QSrzi+SDPYncwy5nVjZydx6qAWXnfszfcktZbYQ
kUAzpoqQrHEqkbEWaRbi0lXGI44w1TWsl0vWwx0IFnTrbiQfeyrGKAFwmcnqFhuj
+enLM99NZKB8OIysigQMZCyl1HCSCXRhhVlRnewxAoGBAIFAzasN2HZPJFAvR5a/
BgtY11VfcbgdVboN/VciTxD1yRgMtR7032uNR81YjX1mxsEs4cxrKZ/5IMQ+S1n+
Mynu5B/AKq6hhrF2zdH/sncYVNOMQjr6wHVishPvXvcw9CK/9eKTf1xBON9XAw10
jLsrs152RjZFaUXMQTIT4Pmo
-----END PRIVATE KEY-----`;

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
}

/** A signed Response for the test IdP (two passes: digest, then signature over the SignedInfo). */
function signedResponse(o: FixtureOpts): string {
  const now = new Date();
  const instant = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const nb = (o.notBefore ?? new Date(now.getTime() - 5 * 60_000)).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const noa = (o.notOnOrAfter ?? new Date(now.getTime() + 5 * 60_000)).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const respId = o.responseId ?? '_resp-test-1';
  const assertId = o.assertionId ?? '_assert-test-1';
  const issuer = o.issuer ?? IDP_ENTITY;
  const audience = o.audience ?? SP_ENTITY;
  const acsUrl = o.acsUrl ?? SP_ACS;
  const nameId = o.nameId ?? o.email;
  const certB64 = TEST_CERT.replace('-----BEGIN CERTIFICATE-----', '').replace('-----END CERTIFICATE-----', '').replace(/\s+/g, '');
  const build = (digest: string, sig: string): string =>
    `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" ID="${respId}" Version="2.0" IssueInstant="${instant}"><saml:Issuer>${issuer}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status><saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" ID="${assertId}" Version="2.0" IssueInstant="${instant}"><saml:Issuer>${issuer}</saml:Issuer><ds:Signature><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/><ds:Reference URI="#${assertId}"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/><ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/></ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue>${digest}</ds:DigestValue></ds:Reference></ds:SignedInfo><ds:SignatureValue>${sig}</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certB64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></ds:Signature><saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${nameId}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${noa}" Recipient="${acsUrl}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${nb}" NotOnOrAfter="${noa}"><saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="${instant}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement><saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>${o.email}</saml:AttributeValue></saml:Attribute><saml:Attribute Name="firstName"><saml:AttributeValue>${o.first ?? 'Test'}</saml:AttributeValue></saml:Attribute><saml:Attribute Name="lastName"><saml:AttributeValue>${o.last ?? 'User'}</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion></samlp:Response>`;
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
  enforce_sso: false, enabled: true, reason: 'saml test', ...over,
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

function idpOf(listBody: unknown, idpId: string): Record<string, unknown> {
  const items = (listBody as { items: Record<string, unknown>[] }).items;
  const item = items.find((x) => x.id === idpId);
  if (!item) throw new Error('the test IdP is not in the list');
  return item;
}

async function postAcs(xml: string, relay: string): Promise<request.Response> {
  return request(app.getHttpServer())
    .post('/api/v1/auth/saml/acs')
    .type('form')
    .redirects(0)
    .send({ SAMLResponse: Buffer.from(xml, 'utf8').toString('base64'), RelayState: relay });
}

function sessionCookie(res: request.Response): string | undefined {
  const set = res.headers['set-cookie'] as unknown;
  const list = Array.isArray(set) ? set : [];
  return (list as string[]).find((c) => c.startsWith('pmis_session='));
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

  it('a duplicated ID and a Response Destination that is not this ACS are refused', () => {
    const good = signedResponse({ email: 'victim@example.invalid' });
    const verifyOf = (xml: string) => verifySamlResponse({ xml, expectedIssuer: IDP_ENTITY, expectedAudience: SP_ENTITY, acsUrl: SP_ACS, certificatePem: TEST_CERT });
    expect(() => verifyOf(good.replace('<saml:Issuer', '<saml:Issuer ID="_assert-test-1"'))).toThrow();
    expect(() => verifyOf(good.replace('<samlp:Response ', '<samlp:Response Destination="https://evil.example.invalid/acs" '))).toThrow();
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
  });

  it('a verified assertion signs the user in with a saml session; a replay is refused', async () => {
    const { idpId, entity } = await setupSaml('happy');
    const user = await makeUser(db, { assigned: false });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [user.id]);
    const xml = signedResponse({ email: user.email, issuer: entity });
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

  it('an unsigned, expired, wrong-issuer or tampered assertion is the same 401', async () => {
    const { idpId, entity } = await setupSaml('reject');
    const user = await makeUser(db, { assigned: false });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [user.id]);
    const good = signedResponse({ email: user.email, issuer: entity });
    expect((await postAcs(signedResponse({ email: user.email, issuer: entity, sign: false }), `idp:${idpId}`)).status).toBe(401);
    expect((await postAcs(signedResponse({ email: user.email, issuer: entity, notOnOrAfter: new Date(Date.now() - 60_000) }), `idp:${idpId}`)).status).toBe(401);
    expect((await postAcs(signedResponse({ email: user.email, issuer: 'https://other.example.invalid/metadata' }), `idp:${idpId}`)).status).toBe(401);
    expect((await postAcs(good.replace('Test', 'Mallory'), `idp:${idpId}`)).status).toBe(401);
    expect((await postAcs(good, 'idp:00000000-0000-0000-0000-000000000000')).status).toBe(401);
  });

  it('an unknown email is refused without JIT; with JIT it provisions a pending account', async () => {
    const { idpId, admin, entity } = await setupSaml('jit');
    const ghost = 'ghost.saml@example.invalid';
    expect((await postAcs(signedResponse({ email: ghost, issuer: entity }), `idp:${idpId}`)).status).toBe(401);
    const list = await admin.call('get', '/settings/integrations/saml');
    const item = idpOf(list.body, idpId);
    const saved = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, idpBody('jit', { jit_provision: true }), { 'If-Match': `"${item.version}"` });
    expect(saved.status).toBe(200);
    const res = await postAcs(signedResponse({ email: ghost, issuer: entity, responseId: '_resp-test-2', assertionId: '_assert-test-2' }), `idp:${idpId}`);
    expect(res.status).toBe(302);
    const row = await db.query("SELECT status, saml_subject FROM users WHERE email = $1", [ghost]);
    expect(row.rows[0].status).toBe('pending_assignment');
    expect(row.rows[0].saml_subject).toBe(ghost);
  });

  it('enforcing SSO blocks the local password for the linked account, and lifting it lets it back in', async () => {
    const { idpId, admin, entity } = await setupSaml('enforce');
    const user = await makeUser(db, { assigned: false });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [user.id]);
    const xml = signedResponse({ email: user.email, issuer: entity });
    expect((await postAcs(xml, `idp:${idpId}`)).status).toBe(302);
    const list = await admin.call('get', '/settings/integrations/saml');
    const item = idpOf(list.body, idpId);
    const enforced = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, idpBody({ enforce_sso: true }), { 'If-Match': `"${item.version}"` });
    expect(enforced.status).toBe(200);
    const denied = await request(app.getHttpServer()).post('/api/v1/auth/local/login').send({ identifier: user.email, password: user.password });
    expect(denied.status).toBe(401);
    const lifted = await admin.call('put', `/settings/integrations/saml/idps/${idpId}`, idpBody('enforce', { enforce_sso: false }), { 'If-Match': `"${(enforced.body as Record<string, unknown>).version}"` });
    expect(lifted.status).toBe(200);
    const ok = await request(app.getHttpServer()).post('/api/v1/auth/local/login').send({ identifier: user.email, password: user.password });
    expect(ok.status).toBe(200);
  });
});
