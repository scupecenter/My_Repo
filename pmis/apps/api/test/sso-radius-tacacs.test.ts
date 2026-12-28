import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  aaaActivationVerdict, aaaAuditEvent, aaaConfigProblems, aaaDeletePlan, aaaFingerprint,
  aaaRetryPlan, buildRadiusAccessRequest, buildRadiusAccountingRequest,
  buildTacacsAccountingRequest, buildTacacsAuthenStart, buildTacacsAuthorRequest,
  parseRadiusAttributes, parseTacacsReply,
  radiusHidePassword, tacacsObfuscate, verifyRadiusResponse,
} from '../src/sso/radius-tacacs';
import {
  ssoActivationVerdict, ssoCertificateDaysLeft, ssoConfigProblems, ssoDeletePlan, ssoFingerprint,
} from '../src/sso/sso-activation-gate';
import { AAA_CONNECTOR_REGISTRATION } from '../src/sso/radius-tacacs';
import { scimCustomAttrs, scimPageSlice } from '../src/common/scim-mapping';
import { SSO_CONNECTOR_REGISTRATION } from '../src/sso/sso-activation-gate';

/** Packages 10/57: SSO gate and RADIUS/TACACS+ native packets (mock vectors). */
describe('sso and aaa packages', () => {
  it('builds a RADIUS Access-Request with hidden PAP password and Message-Authenticator', () => {
    const auth = Buffer.alloc(16, 7);
    const { packet, identifier } = buildRadiusAccessRequest({
      username: 'noc.ops', password: 's3cret-pass', secret: 'shared',
      nasIdentifier: 'core-sw-1', identifier: 42, authenticator: auth,
    });
    expect(packet[0]).toBe(1);
    expect(identifier).toBe(42);
    expect(packet.readUInt16BE(2)).toBe(packet.length);
    expect(packet.includes(Buffer.from('s3cret-pass'))).toBe(false);
    expect(radiusHidePassword('s3cret-pass', 'shared', auth)).toHaveLength(16);
  });
  it('verifies RADIUS responses and refuses forged ones', () => {
    const auth = Buffer.alloc(16, 3);
    const attrs = Buffer.from([18, 4, 111, 107]);
    const head = Buffer.alloc(20);
    head[0] = 2; head[1] = 9; head.writeUInt16BE(20 + attrs.length, 2);
    const mac = createHash('md5').update(Buffer.concat([
      head.subarray(0, 4), auth, attrs, Buffer.from('shared'),
    ])).digest();
    mac.copy(head, 4);
    const packet = Buffer.concat([head, attrs]);
    expect(verifyRadiusResponse(packet, auth, 'shared', 9)).toBe(2);
    expect(verifyRadiusResponse(packet, auth, 'wrong', 9)).toBe(null);
    expect(verifyRadiusResponse(packet, auth, 'shared', 10)).toBe(null);
  });
  it('builds TACACS+ START with obfuscated body and parses replies', () => {
    const { packet, sessionId } = buildTacacsAuthenStart({
      username: 'noc.ops', password: 's3cret-pass', secret: 'shared', sessionId: 12345,
    });
    expect(packet[0]).toBe(0xc0);
    expect(packet.includes(Buffer.from('s3cret-pass'))).toBe(false);
    const body = tacacsObfuscate(packet.subarray(12), sessionId, 'shared', 0xc0, 1);
    expect(body[0]).toBe(1);
    expect(body.subarray(8, 8 + body[4]!).toString()).toBe('noc.ops');

    const replyBody = Buffer.concat([
      Buffer.from([1, 0, 0, 2, 0, 0]), Buffer.from('ok'),
    ]);
    const header = Buffer.alloc(12);
    header[0] = 0xc0; header[1] = 1; header[2] = 2;
    header.writeUInt32BE(sessionId, 4);
    header.writeUInt32BE(replyBody.length, 8);
    const reply = Buffer.concat([
      header, tacacsObfuscate(replyBody, sessionId, 'shared', 0xc0, 2),
    ]);
    expect(parseTacacsReply(reply, 'shared', sessionId)).toEqual({ status: 1, serverMessage: 'ok' });
    expect(parseTacacsReply(reply, 'shared', 999)).toBe(null);
  });
  it('gates AAA activation on allowlist, sealed secret and tested fingerprint', () => {
    const cfg = { protocol: 'radius' as const, host: '10.0.0.10', port: 1812,
      secretSealed: true, enabled: true, timeoutMs: 5000 };
    expect(aaaConfigProblems(cfg, ['10.0.0.10'])).toEqual([]);
    expect(aaaConfigProblems(cfg, ['10.0.0.11'])).toEqual(['host_not_allowlisted']);
    expect(aaaConfigProblems(cfg, [])).toEqual(['host_not_allowlisted']);
    expect(aaaFingerprint({ ...cfg, secretDigest: 'a'.repeat(64) }))
      .not.toBe(aaaFingerprint({ ...cfg, secretDigest: 'b'.repeat(64) }));
    expect(aaaActivationVerdict({ cfg, allowlist: ['10.0.0.10'],
      testedFingerprint: null, testOk: false }).allowed).toBe(false);
    expect(aaaAuditEvent(cfg, 'noc.ops', true)).toMatchObject({ result: 'accept' });
    expect(JSON.stringify(aaaAuditEvent(cfg, 'noc.ops', true))).not.toContain('shared');
    expect(aaaDeletePlan('tacacs')).toHaveLength(4);
  });
  it('gates SSO activation: no env, https endpoint, live certificate, tested fingerprint', () => {
    const cfg = { protocol: 'oidc' as const, enabled: true,
      endpoint: 'https://login.example.com', clientId: 'client-1',
      secretSealed: true, envFallback: false, certificateExpiresAt: null };
    expect(ssoConfigProblems(cfg)).toEqual([]);
    expect(ssoConfigProblems({ ...cfg, envFallback: true })).toEqual(['env_fallback_refused']);
    expect(ssoConfigProblems({ ...cfg, endpoint: 'http://login.example.com' })).toEqual(['endpoint_not_https']);
    expect(ssoActivationVerdict({ cfg, testedFingerprint: null, testOk: false }).allowed).toBe(false);
    expect(ssoFingerprint({ ...cfg, secretDigest: 'a'.repeat(64) }))
      .not.toBe(ssoFingerprint({ ...cfg, secretDigest: 'b'.repeat(64) }));
    expect(ssoCertificateDaysLeft('2027-01-27T00:00:00Z', new Date('2026-12-27T00:00:00Z'))).toBe(31);
    expect(ssoDeletePlan('saml')).toHaveLength(4);
  });
  it('registers SSO (incl. Passkeys) and AAA in the identity catalog', () => {
    expect(SSO_CONNECTOR_REGISTRATION).toMatchObject({ kind: 'sso', category: 'identity' });
    expect(SSO_CONNECTOR_REGISTRATION.capabilities).toEqual(
      expect.arrayContaining(['oidc', 'saml', 'ldap', 'scim', 'passkeys']));
    expect(AAA_CONNECTOR_REGISTRATION.capabilities).toEqual(['radius', 'tacacs']);
  });
  it('proves the Passkeys gate: no secret, no env, OFF allowed, ON needs the tested fingerprint', () => {
    const cfg = { protocol: 'passkeys' as const, enabled: true, endpoint: '', clientId: '',
      secretSealed: false, envFallback: false, certificateExpiresAt: null };
    expect(ssoConfigProblems(cfg)).toEqual([]);
    expect(ssoConfigProblems({ ...cfg, envFallback: true })).toEqual(['env_fallback_refused']);
    expect(ssoActivationVerdict({ cfg: { ...cfg, enabled: false },
      testedFingerprint: null, testOk: false }).allowed).toBe(true);
    expect(ssoActivationVerdict({ cfg, testedFingerprint: null, testOk: false }).allowed).toBe(false);
    expect(ssoActivationVerdict({ cfg, testedFingerprint: ssoFingerprint(cfg), testOk: true }).allowed).toBe(true);
    expect(ssoDeletePlan('passkeys')).toHaveLength(4);
  });
  it('fingerprints cover the whole non-secret configuration, not only the endpoint', () => {
    const base = { protocol: 'ldap' as const, enabled: true, endpoint: 'ldaps://dc.example.com',
      clientId: 'cn=svc', secretSealed: true, envFallback: false, certificateExpiresAt: null };
    expect(ssoFingerprint({ ...base, configDigest: 'a'.repeat(64) }))
      .not.toBe(ssoFingerprint({ ...base, configDigest: 'b'.repeat(64) }));
    const aaa = { protocol: 'radius' as const, host: '10.0.0.10', port: 1812,
      secretSealed: true, enabled: true, timeoutMs: 5000, allowlist: ['10.0.0.10'] };
    expect(aaaFingerprint(aaa)).not.toBe(aaaFingerprint({ ...aaa, allowlist: ['10.0.0.10', '10.0.0.11'] }));
    expect(aaaFingerprint(aaa)).not.toBe(aaaFingerprint({ ...aaa, timeoutMs: 9000 }));
  });
  it('retries AAA with bounded backoff and one dedupe identity per attempt set', () => {
    const plan = aaaRetryPlan('radius', 'noc.ops', 'fp');
    expect(plan.attempts).toBe(3);
    expect(plan.backoffMs).toEqual([250, 750]);
    expect(plan.dedupeKey).toHaveLength(64);
    expect(aaaRetryPlan('radius', 'noc.ops', 'fp').dedupeKey).toBe(plan.dedupeKey);
  });
  it('builds RADIUS accounting and TACACS+ author/accounting natively, parses attributes', () => {
    const acct = buildRadiusAccountingRequest({ username: 'noc.ops', secret: 'shared',
      statusType: 1, sessionId: 'sess-1', identifier: 7 });
    expect(acct.packet[0]).toBe(4);
    expect(parseRadiusAttributes(acct.packet).map((a) => a.type)).toEqual(expect.arrayContaining([1, 40, 44, 80]));
    const author = buildTacacsAuthorRequest({ username: 'noc.ops', secret: 'shared', sessionId: 99,
      args: ['service=shell', 'cmd=show'] });
    expect(author.packet[1]).toBe(2);
    const tacAcct = buildTacacsAccountingRequest({ username: 'noc.ops', secret: 'shared', sessionId: 100,
      flags: 2, args: ['task_id=1'] });
    expect(tacAcct.packet[1]).toBe(3);
    expect(tacAcct.packet.includes(Buffer.from('task_id=1'))).toBe(false);
  });
  it('SCIM pagination is unbounded and custom mapping never overrides local-owned fields', () => {
    const items = Array.from({ length: 500 }, (_, i) => i);
    expect(scimPageSlice(items, '401', '500').Resources).toHaveLength(100);
    expect(scimPageSlice(items).Resources).toHaveLength(500);
    const attrs = scimCustomAttrs({ title: 'Tech', employeeNumber: 'E-1', role: 'admin',
      'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': { department: 'NOC', costCenter: 'CC1' } });
    expect(attrs).toMatchObject({ title: 'Tech', custom_employee_number: 'E-1', department: 'NOC', custom_cost_center: 'CC1' });
    expect(attrs.role).toBeUndefined();
  });
});

import { SSO_CATALOG, mapSsoInboundRow, ssoConflictDecision, ssoRetryDecision, ssoReportRows, ssoMobileStatus } from "../src/sso/sso-inbound";
import { readFileSync } from "node:fs";
describe("packages 10/57 audit completion", () => {
  it("central catalogue tab 3, OFF, ar/en, native features, report/mobile", () => {
    expect(SSO_CATALOG.map((e) => e.key)).toEqual(["sso", "radius", "tacacs"]);
    for (const e of SSO_CATALOG) {
      expect(e.tab).toBe(3); expect(e.tabKey).toBe("identity_security");
      expect(e.defaultEnabled).toBe(false); expect(e.labelAr.length).toBeGreaterThan(0);
    }
    expect(SSO_CATALOG[0].nativeFeatures).toContain("oidc_userinfo");
    expect(SSO_CATALOG[0].nativeFeatures).toContain("ldap_paged_results");
    expect(SSO_CATALOG[0].nativeFeatures).toContain("passkeys_webauthn");
    expect(SSO_CATALOG[1].nativeFeatures).toContain("accounting_request");
    expect(SSO_CATALOG[2].nativeFeatures).toContain("authorization_request");
    expect(SSO_CATALOG[2].nativeFeatures).toContain("accounting_request");
    expect(ssoReportRows({})[0]).toMatchObject({ key: "sso", tab: 3 });
    expect(ssoMobileStatus({}, "ar")[0]!.label).toContain("الدخول");
  });
  it("inbound mapping/FK/conflict/retry", () => {
    const fm = [{ source: "sub", target: "external_id", required: true },
      { source: "groups", target: "group_id", fk_entity: "group", required: true }];
    const ok = mapSsoInboundRow(fm, { sub: "u1", groups: "admins" }, (_e, id) => (id === "admins" ? "g-uuid" : null));
    expect(ok.mapped).toEqual({ external_id: "u1", group_id: "g-uuid" });
    expect(mapSsoInboundRow(fm, { sub: "u1", groups: "nope" }, () => null).error).toContain("unresolved");
    expect(ssoConflictDecision("manual", { local: { email: "a@x" } }, { email: "b@x" })).toBe("conflict");
    expect(ssoConflictDecision("external_wins", { local: { email: "a@x" } }, { email: "b@x" })).toBe("applied");
    expect(ssoRetryDecision({ attempt: 1, retryable: true }).action).toBe("retry");
    expect(ssoRetryDecision({ attempt: 5, retryable: true }).action).toBe("dead_letter");
  });
  it("every AAA/OIDC/mapping surface has a production caller in sso.service", () => {
    const svc = readFileSync(new URL("../src/sso/sso.service.ts", import.meta.url), "utf8");
    for (const fn of ["fetchOidcUserinfo", "buildRadiusAccountingRequest",
      "buildTacacsAuthorRequest", "buildTacacsAccountingRequest",
      "parseRadiusAttributes", "aaaDeletePlan", "ssoDeletePlan",
      "ssoCertificateDaysLeft", "ssoConflictDecision", "ssoRetryDecision",
      "mapSsoInboundRow", "AAA_DEFAULT_PORT"]) {
      expect(svc.split(fn).length).toBeGreaterThan(2);
    }
  });
  it("migration: settings tab 3, FORCE RLS, one outbox, inbound FK", () => {
    const sql = readFileSync(new URL("../prisma/migrations/9999896_sso_aaa_audit_completion/migration.sql", import.meta.url), "utf8");
    expect(sql).toContain("settings_registry");
    expect(sql).toContain('"tab": 3');
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("automation_event_outbox");
    expect(sql).toContain("public.sso_identities");
    expect(sql).not.toContain("sso_inbound_links");
    expect(sql).not.toContain("CREATE TABLE");
    expect(sql).toContain("sso_report_json");
    expect(sql).not.toContain("process.env");
  });
});
