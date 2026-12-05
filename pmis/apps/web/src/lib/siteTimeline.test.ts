import { describe, expect, it } from 'vitest';
import { buildTimeline } from './siteTimeline';

describe('LNK-S1 merged site timeline', () => {
  it('merges audit rows, snags (raised and closed) and documents, newest first', () => {
    const t = buildTimeline({
      audit: [{ id: 1, at: '2026-12-01T10:00:00Z', action: 'task.approve', entity_type: 'task', actor: { display_name: 'Sara' } }],
      snags: [{ id: 's1aaaaaaaa', title: 'Cable tray', raised_at: '2026-11-30T08:00:00Z', closed_at: '2026-12-02T09:00:00Z' }],
      documents: [{ file: { id: 'f1', original_name: 'layout.pdf', uploaded_at: '2026-12-01T12:00:00Z' } }],
    });
    expect(t.map((e) => e.kind)).toEqual(['snag_closed', 'document', 'audit', 'snag_raised']);
    expect(t[2]).toMatchObject({ label: 'task.approve (task)', who: 'Sara' });
  });
  it('leaves a source out when the caller could not read it, and drops rows with no valid date', () => {
    const t = buildTimeline({ snags: [{ id: 's2bbbbbbbb', snag_type: { name_en: 'Paint' }, raised_at: 'not a date' }, { id: 's3cccccccc', raised_at: '2026-12-01T00:00:00Z' }] });
    expect(t).toHaveLength(1);
    expect(t[0]!.label).toBe('s3cccccc');
  });
});
