import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { knowledgeConfigOf, parseLessonQuery, textOf } from '../src/knowledge/knowledge.query';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021741_knowledge_values', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '202701021741_knowledge_values.sql'), 'utf8');
const svc = readFileSync(join(__dirname, '..', 'src', 'knowledge', 'knowledge.service.ts'), 'utf8');

describe('knowledge base query (FT2-16)', () => {
  it('accepts an empty query and trims the text', () => {
    expect(parseLessonQuery({})).toEqual({ ok: true, value: { q: '', category: null, siteId: null, offset: 0, limit: null } });
    const r = parseLessonQuery({ q: '  permit ', category: 'Safety', offset: '20', limit: '10', site_id: '00000000-0000-4000-8000-000000000001' });
    expect(r.ok && r.value).toMatchObject({ q: 'permit', category: 'Safety', offset: 20, limit: 10, siteId: '00000000-0000-4000-8000-000000000001' });
  });
  it('refuses a long text, a bad category, a bad site id, a bad offset and a bad limit, each with its path', () => {
    const r = parseLessonQuery({ q: 'x'.repeat(101), category: 'a b', site_id: 'nope', offset: '-1', limit: '51' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.path).sort()).toEqual(['/category', '/limit', '/offset', '/q', '/site_id']);
  });
  it('reads the settings with the catalogue defaults for a missing or odd value', () => {
    expect(knowledgeConfigOf([])).toEqual({ only_approved: true, page_size: 20 });
    expect(knowledgeConfigOf([{ key: 'knowledge.only_approved', value: false }, { key: 'knowledge.page_size', value: 8 }])).toEqual({ only_approved: false, page_size: 8 });
    expect(knowledgeConfigOf([{ key: 'knowledge.page_size', value: 500 }]).page_size).toBe(20);
  });
  it('reads a text from the record data only when it is a non-empty text', () => {
    expect(textOf({ a: ' x ' }, 'a')).toBe('x');
    expect(textOf({ a: '  ' }, 'a')).toBeNull();
    expect(textOf({ a: 3 }, 'a')).toBeNull();
    expect(textOf(null, 'a')).toBeNull();
  });
});

describe('knowledge base service and migration 8603', () => {
  it('reads only the lessons register, checks the module right and the regions, never a table of its own', () => {
    expect(svc).toContain("r.register_key = 'lessons_learned'");
    expect(svc).toContain('this.access.regions("lessons_learned", "view")');
    expect(svc).toContain('r.is_current AND r.voided_at IS NULL');
    expect(svc).not.toMatch(/INSERT |UPDATE |DELETE /);
  });
  it('the migration is byte-identical to its mirror and adds the two keys without a table, policy or grant', () => {
    expect(mig).toBe(mirror);
    expect(mig).toContain('"knowledge.page_size", "kind": "int", "min": 5, "max": 50, "default": 20');
    expect(mig).toContain('"knowledge.only_approved", "kind": "bool", "default": true');
    expect(mig).not.toMatch(/CREATE TABLE|CREATE POLICY|GRANT |ALTER TABLE/i);
  });
});
