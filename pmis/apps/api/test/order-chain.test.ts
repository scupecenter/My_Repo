import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LNK-S3: the chain of an order is read only, built on record_related (so the view right and region of each register apply), and has a bound.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('order chain route', () => {
  it('is a GET on procurement/:entity_id/chain, read only, no write call', () => {
    const c = read('../src/registers/p4c.controller.ts');
    expect(c).toMatch(/@Get\('procurement\/:entity_id\/chain'\)/);
    const s = read('../src/registers/p4c.service.ts');
    const body = s.slice(s.indexOf('async orderChain'), s.indexOf('POST /registers/hlc/legacy-migration'));
    expect(body).toContain('record_related');
    expect(body).not.toMatch(/INSERT|UPDATE|DELETE/);
    expect(body).toContain("requireRegions('procurement', 'view')");
    expect(body).toContain('CHAIN_MAX_NODES');
  });
  it('the bounds are 3 steps and 150 records, as the contract says', () => {
    const s = read('../src/registers/p4c.service.ts');
    expect(s).toContain('CHAIN_DEPTH = 3');
    expect(s).toContain('${g.field}|${g.direction}');
    expect(s).toContain('CHAIN_MAX_NODES = 150');
    expect(s).toContain('CHAIN_MAX_READS = 150');
    expect(s).toContain('CHAIN_MAX_MS = 6000');
    const y = read('../../../contracts/openapi.yaml');
    expect(y).toContain('/registers/procurement/{entity_id}/chain:');
    expect(y).toContain('At most 150 records');
  });
});
