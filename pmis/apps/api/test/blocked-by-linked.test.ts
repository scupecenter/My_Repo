import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// LNK-S4: the linked register records are information only; they never change `blocked` or `items`, and they obey the view right and region.
const s = readFileSync(join(__dirname, '..', 'src', 'insights', 'insights.service.ts'), 'utf8');
const body = s.slice(s.indexOf('async blockedBy'), s.indexOf('Frozen plans'));

describe('blockedBy linked_pending', () => {
  it('is read only, bounded, limited to registers in a declared link, and scoped by the caller view right', () => {
    expect(body).toContain('register_link_pairs()');
    expect(body).toContain("wf_actor_regions(k, 'view')");
    expect(body).toContain('LINKED_PENDING_MAX + 1');
    expect(body).toContain('linked_pending_more');
    expect(body).not.toMatch(/INSERT|UPDATE |DELETE/);
  });
  it('does not feed `blocked`', () => {
    expect(body).toContain('blocked: items.length > 0,');
    expect(body.indexOf('linked_pending')).toBeGreaterThan(-1);
    expect(body).not.toMatch(/blocked: [^\n]*linked_pending/);
  });
});
