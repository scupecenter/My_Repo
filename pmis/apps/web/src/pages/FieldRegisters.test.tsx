import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { RegisterDefinition, RegisterField, RegisterRecord } from '@/api/types';
import { FieldRegistersPanel, type EntryDraft } from '@/components/FieldRegistersPanel';
import { enqueue, memoryStore } from '@/lib/fieldOutbox';
import { entryFields, entryProblems, entrySupported } from '@/lib/fieldRegisters';
import { apiSender, syncOutbox } from '@/lib/fieldSync';
import { renderApp, signIn, pickSelect, readSelectOptions } from '@/test/utils';

/** Offline register entry in Field mode (migration 1502, contract 0.15.1502). */
const F = (code: string, type: RegisterField['type'], extra: Partial<RegisterField> = {}): RegisterField => ({ code, label_en: code, type, ...extra }) as RegisterField;
const DEF = { register_key: 'procurement', name_en: 'Procurement', module_key: 'procurement', site_scoped: true, approval_levels: 2, fields: [F('title', 'text', { required: true }), F('qty', 'number')] } as unknown as RegisterDefinition;
const HARD = { ...DEF, register_key: 'hard', name_en: 'Hard', fields: [F('owner', 'user', { required: true })] } as unknown as RegisterDefinition;
const REC = { id: 'R-1', register_key: 'procurement', state: 'entry', version: 3, data: { title: 'Old' }, allowed_actions: ['edit'] } as unknown as RegisterRecord;
const SITE = '11111111-1111-4111-8111-111111111111';
const LIM = { max_queue: 20, max_photo_mb: 8 };

afterEach(() => { vi.restoreAllMocks(); });

describe('offline register entry rules', () => {
  it('a register with a required field that needs a live list is not offered offline', () => {
    expect(entrySupported(DEF)).toBe(true);
    expect(entrySupported(HARD)).toBe(false);
    expect(entryProblems(DEF, {})).toEqual(['title']);
    expect(entryProblems(DEF, { title: 'x', qty: 'a' })).toEqual(['qty']);
  });

  it('999711: list_code options and multi_list work offline; required file does not; deprecated duplicates are hidden', () => {
    const def = { ...DEF, fields: [
      F('category', 'list', { required: true, options: [{ value: 'Safety', label_en: 'Safety' }] }),
      F('tags', 'multi_list', { options: [{ value: 'A', label_en: 'A' }, { value: 'B', label_en: 'B' }] }),
      F('when', 'date', { required: true }),
      F('legacy', 'text', { deprecated_by: 'benefit_reviews' }),
    ] } as unknown as RegisterDefinition;
    expect(entrySupported(def)).toBe(true);
    expect(entryFields(def).map((f) => f.code)).toEqual(['category', 'tags', 'when']);
    expect(entryProblems(def, { category: 'Safety', tags: ['A'], when: '2026-12-24' })).toEqual([]);
    expect(entryProblems(def, { category: 'Nope', tags: ['C'], when: '24/12/2026' })).toEqual(['category', 'tags', 'when']);
    const fileDef = { ...DEF, fields: [F('photo', 'file', { required: true })] } as unknown as RegisterDefinition;
    expect(entrySupported(fileDef)).toBe(false);
  });

  it('sends a new entry with the action id as Idempotency-Key, and a change with the version it was read at', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({} as never);
    const s = memoryStore();
    await enqueue(s, { kind: 'register_entry', snagId: 'reg:new', snagLabel: 'P', siteId: SITE, registerKey: 'procurement', recordData: { title: 'A' } }, LIM);
    await enqueue(s, { kind: 'register_entry', snagId: 'reg:R-1', snagLabel: 'P', siteId: SITE, registerKey: 'procurement', recordId: 'R-1', baseVersion: 3, recordData: { title: 'B' } }, LIM);
    const r = await syncOutbox(s, apiSender);
    expect(r.sent).toBe(2);
    expect(post).toHaveBeenCalledWith('/registers/procurement/records', expect.objectContaining({ body: { site_id: SITE, data: { title: 'A' } }, idempotencyKey: expect.any(String) }));
    expect(patch).toHaveBeenCalledWith('/registers/procurement/records/R-1', expect.objectContaining({ version: 3, body: { data: { title: 'B' } } }));
  });

  it('a record someone else changed (412) needs attention, nothing is overwritten and nothing else of that record is sent', async () => {
    vi.spyOn(api, 'patch').mockRejectedValue(new ApiError(412, { type: 'x', title: 'Changed', status: 412, code: 'precondition_failed', detail: 'The record changed.' } as never));
    const s = memoryStore();
    await enqueue(s, { kind: 'register_entry', snagId: 'reg:R-1', snagLabel: 'P', siteId: SITE, registerKey: 'procurement', recordId: 'R-1', baseVersion: 3, recordData: { title: 'B' } }, LIM);
    const r = await syncOutbox(s, apiSender);
    expect(r).toMatchObject({ sent: 0, attention: 1 });
    expect((await s.list())[0]).toMatchObject({ state: 'attention', reason: 'record_changed', message: 'The record changed.' });
  });
});

describe('Field register panel', () => {
  it('lists only the allowed, supported registers, validates and queues an entry; an entry can be changed', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const queued: EntryDraft[] = [];
    renderApp(<FieldRegistersPanel siteId={SITE} keys={['procurement', 'hard']} defs={[DEF, HARD]} entries={[REC]} loadEntries={() => undefined} onQueue={async (d) => { queued.push(d); return true; }} />);
    const pick = await screen.findByTestId('field-reg-kind');
    expect(await readSelectOptions(u, pick)).toHaveLength(2);
    await pickSelect(u, pick, 'procurement');
    await u.click(screen.getByTestId('field-reg-queue'));
    expect(queued).toHaveLength(0);
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    await u.type(screen.getByTestId('reg-field-title'), 'Cement');
    await u.click(screen.getByTestId('field-reg-queue'));
    expect(queued[0]).toMatchObject({ registerKey: 'procurement', data: { title: 'Cement' } });
    expect(queued[0]?.recordId).toBeUndefined();
    await pickSelect(u, screen.getByTestId('field-reg-kind'), 'procurement');
    await u.click(await screen.findByTestId('field-reg-edit'));
    expect(screen.getByTestId('field-reg-editing')).toBeInTheDocument();
    await u.type(screen.getByTestId('reg-field-title'), ' 2');
    await u.click(screen.getByTestId('field-reg-queue'));
    expect(queued[1]).toMatchObject({ recordId: 'R-1', baseVersion: 3, data: { title: 'Old 2' } });
  });
});
