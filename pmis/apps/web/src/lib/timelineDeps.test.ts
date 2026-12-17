import { describe, expect, it } from 'vitest';
import { buildRecordDeps, recordAnchorDay, type DepRow } from './timelineDeps';

const row = (id: string, data: Record<string, unknown> = {}, approved?: string, created = '2026-01-01T08:00:00Z', entity?: string): DepRow =>
  ({ id, entity_id: entity ?? null, data, approved_at: approved ?? null, created_at: created });

describe('recordAnchorDay', () => {
  it('places a record at its approval date, else its creation date', () => {
    expect(recordAnchorDay(row('a', {}, '2026-02-10T12:30:00Z'))).toBe(Math.floor(Date.parse('2026-02-10T00:00:00Z') / 86_400_000));
    expect(recordAnchorDay(row('a', {}, undefined, '2026-01-05T09:15:00Z'))).toBe(Math.floor(Date.parse('2026-01-05T00:00:00Z') / 86_400_000));
    expect(recordAnchorDay({})).toBeNull();
  });
});

describe('buildRecordDeps', () => {
  const links = [{ field: 'advance_id' }, { field: 'order_id' }];
  it('draws a line from the record depended on to the dependent record, matched by version id or entity id', () => {
    const rows = [
      row('v1', {}, '2026-01-10', undefined, 'e1'),
      row('v2', { advance_id: 'v1' }, '2026-01-20'),
      row('v3', { order_id: 'e1' }, '2026-01-25'),
    ];
    const deps = buildRecordDeps(rows, links);
    expect(deps).toHaveLength(2);
    expect(deps[0]).toMatchObject({ field: 'advance_id', fromId: 'v1', toId: 'v2', fromRow: 0, toRow: 1, backwards: false });
    expect(deps[1]).toMatchObject({ field: 'order_id', fromId: 'v1', toId: 'v3', fromRow: 0, toRow: 2 });
    expect(deps[0]!.fromDay).toBe(recordAnchorDay(rows[0]!));
    expect(deps[0]!.toDay).toBe(recordAnchorDay(rows[1]!));
  });
  it('flags a dependency dated after its dependent as backwards', () => {
    const rows = [row('v1', {}, '2026-02-01'), row('v2', { advance_id: 'v1' }, '2026-01-10')];
    expect(buildRecordDeps(rows, links)[0]!.backwards).toBe(true);
  });
  it('skips self links, empty values, unknown targets and undeclared fields, and dedupes a pair', () => {
    const rows = [
      row('v1', {}, undefined),
      row('v2', { advance_id: 'v2', order_id: '', other_id: 'v1' }, undefined),
      row('v3', { advance_id: 'not-on-screen' }, undefined),
      row('v4', { advance_id: 'v1', order_id: 'v1' }, undefined),
    ];
    const deps = buildRecordDeps(rows, links);
    expect(deps).toHaveLength(1);
    expect(deps[0]).toMatchObject({ fromId: 'v1', toId: 'v4' });
  });
  it('draws nothing without declared links', () => {
    expect(buildRecordDeps([row('v1'), row('v2', { advance_id: 'v1' })], [])).toEqual([]);
  });
});
