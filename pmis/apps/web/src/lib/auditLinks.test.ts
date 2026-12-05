import { describe, expect, it } from 'vitest';
import { auditEntityHref, auditSiteHref } from './auditLinks';

const S = 'a0000000-0000-4000-8000-000000000100', E = 'b0000000-0000-4000-8000-000000000200';

describe('audit links (ML-03)', () => {
  it('links the site', () => {
    expect(auditSiteHref({ entity_type: 'task', site_id: S })).toBe(`/sites/${S}`);
    expect(auditSiteHref({ entity_type: 'site', entity_id: S })).toBe(`/sites/${S}`);
    expect(auditSiteHref({ entity_type: 'setting', site_id: null })).toBeNull();
    expect(auditSiteHref({ entity_type: 'task', site_id: 'nope' })).toBeNull();
  });
  it('links a task, snag, document and register record', () => {
    expect(auditEntityHref({ entity_type: 'task', entity_id: E, site_id: S })).toBe(`/sites/${S}?task=${E}`);
    expect(auditEntityHref({ entity_type: 'snag', entity_id: E, site_id: S })).toBe(`/sites/${S}?snag=${E}`);
    expect(auditEntityHref({ entity_type: 'document', entity_id: E, site_id: S })).toBe(`/sites/${S}?doc=${E}`);
    expect(auditEntityHref({ entity_type: 'register_record', entity_id: E, after: { register_key: 'issues' } })).toBe(`/registers/issues?record=${E}`);
    expect(auditEntityHref({ entity_type: 'register_record', entity_id: E, before: { register_key: 'risks' }, after: {} })).toBe(`/registers/risks?record=${E}`);
  });
  it('gives no link when the row does not say enough', () => {
    expect(auditEntityHref({ entity_type: 'register_record', entity_id: E })).toBeNull();
    expect(auditEntityHref({ entity_type: 'register_record', entity_id: E, after: { register_key: '../x' } })).toBeNull();
    expect(auditEntityHref({ entity_type: 'task', entity_id: E, site_id: null })).toBeNull();
    expect(auditEntityHref({ entity_type: 'setting', entity_id: 'documents.qc' })).toBeNull();
    expect(auditEntityHref({ entity_type: 'task', entity_id: 'x', site_id: S })).toBeNull();
  });
});
