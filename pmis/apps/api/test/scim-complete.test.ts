import { describe, expect, it } from 'vitest';
import {
  scimApplyFieldMapping, scimAttrsOf, scimAttrsOnto, scimEtag, scimEtagMatches, scimFilterMatches, scimPage, scimProject, scimSecretFingerprint, scimSort,
} from '../src/common/scim-resource';
import { readFileSync } from 'node:fs';
import { scimActivationProof, scimActivationProofValid, scimGateConfig } from '../src/integrations/external-integrations.service';

const users: Array<{ id: string; [key: string]: unknown }> = [
  { id: '1', userName: 'a@x.io', displayName: 'Ann', active: true, emails: [{ value: 'a@x.io', primary: true }], title: 'Engineer', meta: { version: 'v1' } },
  { id: '2', userName: 'b@x.io', displayName: 'Bob', active: false, emails: [{ value: 'b@x.io', primary: true }], title: 'Manager', meta: { version: 'v2' } },
  { id: '3', userName: 'c@y.io', displayName: 'Cat', active: true, emails: [{ value: 'c@y.io', primary: true }], meta: { version: 'v3' } },
];

describe('SCIM complete (package 14)', () => {
  it('filter operators eq/ne/co/sw/ew/pr/and/or/not', () => {
    expect(users.filter((u) => scimFilterMatches(u, 'active eq true')).map((u) => u.id)).toEqual(['1', '3']);
    expect(users.filter((u) => scimFilterMatches(u, 'userName co "@x.io" and title pr')).map((u) => u.id)).toEqual(['1', '2']);
    expect(users.filter((u) => scimFilterMatches(u, 'displayName sw "A" or displayName ew "b"')).map((u) => u.id)).toEqual(['1', '2']);
    expect(users.filter((u) => scimFilterMatches(u, 'not (active eq false)')).map((u) => u.id)).toEqual(['1', '3']);
    expect(users.filter((u) => scimFilterMatches(u, 'title ne "Engineer"')).map((u) => u.id)).toEqual(['2']);
    expect(() => scimFilterMatches(users[0], 'userName eq')).toThrow();
  });
  it('pagination startIndex/count with totalResults preserved', () => {
    expect(scimPage(users, '2', '1')).toEqual({ items: [users[1]], totalResults: 3, startIndex: 2, itemsPerPage: 1 });
    expect(scimPage(users, undefined, '0').items).toEqual([]);
    expect(scimPage(users, '99', '10').items).toEqual([]);
    expect(scimPage(users, '1', '5000').items).toHaveLength(3); // pagination has no cap
    expect(scimPage(users, 'x', '-1').startIndex).toBe(1);
  });
  it('sorting by attribute both directions', () => {
    expect(scimSort(users, 'displayName', 'descending').map((u) => u.id)).toEqual(['3', '2', '1']);
    expect(scimSort(users, 'userName', 'ascending').map((u) => u.id)).toEqual(['1', '2', '3']);
  });
  it('attributes / excludedAttributes projection keeps id and schemas', () => {
    const r = { schemas: ['s'], ...users[0] };
    expect(scimProject(r, 'displayName,title', undefined)).toEqual({ schemas: ['s'], id: '1', displayName: 'Ann', title: 'Engineer' });
    expect(scimProject(r, undefined, 'title,meta')).not.toHaveProperty('title');
  });
  it('full attribute set is captured, secrets and unknown keys dropped', () => {
    const attrs = scimAttrsOf({
      name: { givenName: 'Ann', familyName: 'Lee', formatted: 'Ann Lee' },
      phoneNumbers: [{ value: '+2181', type: 'mobile', primary: true }],
      title: 'Engineer', userType: 'Employee', preferredLanguage: 'ar', locale: 'ar-LY',
      timezone: 'Africa/Tripoli', profileUrl: 'https://x.io/a', password: 'nope', evil: 1,
      'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': { department: 'IT', employeeNumber: 'E1', manager: { value: 'm1' } },
    });
    expect(attrs).toMatchObject({ title: 'Engineer', department: 'IT', employeeNumber: 'E1' });
    expect(attrs).not.toHaveProperty('password');
    expect(attrs).not.toHaveProperty('evil');
  });
  it('custom field mapping stores provider attrs under local names, drops forbidden keys', () => {
    const attrs = scimApplyFieldMapping(
      { jobTitle: 'Engineer', deptCode: 'IT', password: 'nope' },
      { title: 'jobTitle', department: 'deptCode', password: 'password', '__proto__': 'jobTitle' },
      { title: 'Old' });
    expect(attrs).toEqual({ title: 'Engineer', department: 'IT' });
    expect(scimApplyFieldMapping({ a: 1 }, null, { x: 1 })).toEqual({ x: 1 });
  });
  it('secret fingerprint is stable, 16 hex chars, never the secret', () => {
    const fp = scimSecretFingerprint('test-integration-secret-0123456789');
    expect(fp).toMatch(/^[0-9a-f]{16}$/);
    expect(fp).toBe(scimSecretFingerprint('test-integration-secret-0123456789'));
    expect(fp).not.toBe(scimSecretFingerprint('other-secret-0123456789'));
    expect(scimSecretFingerprint(null)).toBeNull();
  });
  it('etag is stable and changes with updated_at', () => {
    expect(scimEtag('1', '2026-01-01T00:00:00Z')).toBe(scimEtag('1', '2026-01-01T00:00:00Z'));
    expect(scimEtag('1', '2026-01-01T00:00:00Z')).not.toBe(scimEtag('1', '2026-01-02T00:00:00Z'));
  });

  it('custom mapped attrs return under their local name; reserved names never shadow core', () => {
    const r = scimAttrsOnto({ id: '1', userName: 'a@x.io' },
      { costCenterCode: 'CC-9', title: 'Engineer', department: 'IT', id: 'evil', password: 'nope' });
    expect(r.costCenterCode).toBe('CC-9');
    expect(r.id).toBe('1');
    expect(r).not.toHaveProperty('password');
    expect((r['urn:ietf:params:scim:schemas:extension:enterprise:2.0:User'] as { department: string }).department).toBe('IT');
    expect(scimApplyFieldMapping({ password: 'nope' }, { title: 'password' }, {})).toEqual({});
  });
  it('dotted and enterprise-urn filter attributes resolve; bad paging/sortOrder is refused', () => {
    const u = { id: '1', name: { givenName: 'Ann' }, emails: [{ value: 'a@x.io' }],
      'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': { department: 'IT' } };
    expect(scimFilterMatches(u, 'name.givenName eq "Ann"')).toBe(true);
    expect(scimFilterMatches(u, 'emails.value eq "a@x.io"')).toBe(true);
    expect(scimProject(u, 'name.givenName', undefined)).toHaveProperty('name');
    expect(() => scimPage(users, 'x', '1')).toThrow();
    expect(() => scimSort(users, 'displayName', 'sideways')).toThrow();
  });
  it('etag header matching is weak and honours *', () => {
    const etag = scimEtag('1', '2026-01-01T00:00:00Z');
    expect(scimEtagMatches(etag, etag)).toBe(true);
    expect(scimEtagMatches(etag.replace('W/', ''), etag)).toBe(true);
    expect(scimEtagMatches('*', etag)).toBe(true);
    expect(scimEtagMatches('W/"other"', etag)).toBe(false);
    expect(scimEtagMatches(undefined, etag)).toBe(false);
  });
});

describe('SCIM test-before-enable + outbox (package 14)', () => {
  it('proof binds gate config and token; any change or expiry invalidates', () => {
    const key = Buffer.alloc(32, 7);
    const cfg = { field_mapping: { title: 'jobTitle' }, conflict_policy: 'manual' };
    const proof = scimActivationProof(key, cfg, 'tok-1234567890', Date.now() + 60_000);
    expect(scimActivationProofValid(key, proof, cfg, 'tok-1234567890')).toBe(true);
    expect(scimActivationProofValid(key, proof, { ...cfg, conflict_policy: 'local_wins' }, 'tok-1234567890')).toBe(false);
    expect(scimActivationProofValid(key, proof, cfg, 'other-token')).toBe(false);
    const expired = scimActivationProof(key, cfg, 'tok-1234567890', Date.now() - 1);
    expect(scimActivationProofValid(key, expired, cfg, 'tok-1234567890')).toBe(false);
    expect(scimGateConfig({ ...cfg, secret_fingerprint: 'a'.repeat(16), other: 1 }))
      .toEqual({ ...cfg, secret_fingerprint: 'a'.repeat(16) });
  });
  it('migration: one outbox, delivery log, tab-3 seed, mirror identical', () => {
    const mig = readFileSync(new URL('../prisma/migrations/202701021319_scim_complete/migration.sql', import.meta.url), 'utf8');
    const mirror = readFileSync(new URL('../../../db/sql/202701021319_scim_complete.sql', import.meta.url), 'utf8');
    expect(mirror).toBe(mig);
    for (const needle of ['scim_event_emit', 'scim_delivery_log_json', 'scim_test_counts',
      'automation_event_outbox', 'FORCE ROW LEVEL SECURITY',
      "'integrations.connector.scim'", '"tab": 3', '"package": 14']) {
      expect(mig).toContain(needle);
    }
    const svc = readFileSync(new URL('../src/integrations/external-integrations.service.ts', import.meta.url), 'utf8');
    expect(svc).not.toContain("code: 'scim_disabled'");
    expect(svc).toContain('Test SCIM successfully before enabling it');
  });
});
