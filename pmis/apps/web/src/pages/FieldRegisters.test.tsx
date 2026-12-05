import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { RegisterDefinition, RegisterField, RegisterRecord } from '@/api/types';
import { FieldRegistersPanel, type EntryDraft } from '@/components/FieldRegistersPanel';
import { enqueue, memoryStore } from '@/lib/fieldOutbox';
import { entryProblems, entrySupported } from '@/lib/fieldRegisters';
import { apiSender, clearFieldSenders, syncOutbox } from '@/lib/fieldSync';
import { registerFieldEntrySender } from '@/api/fieldRegisters';
import { renderApp, signIn } from '@/test/utils';

/** Offline register entry in Field mode (migration 1767, contract 0.15.1767). */
const F = (code: string, type: RegisterField['type'], extra: Partial<RegisterField> = {}): RegisterField => ({ code, label_en: code, type, ...extra }) as RegisterField;
const DEF = { register_key: 'procurement', name_en: 'Procurement', module_key: 'procurement', site_scoped: true, approval_levels: 2, fields: [F('title', 'text', { required: true }), F('qty', 'number')] } as unknown as RegisterDefinition;
const HARD = { ...DEF, register_key: 'hard', name_en: 'Hard', fields: [F('owner', 'user', { required: true })] } as unknown as RegisterDefinition;
const REC = { id: 'R-1', register_key: 'procurement', state: 'entry', version: 3, data: { title: 'Old' }, allowed_actions: ['edit'] } as unknown as RegisterRecord;
const SITE = '11111111-1111-4111-8111-111111111111';
const LIM = { max_queue: 20, max_photo_mb: 8 };

afterEach(() => { vi.restoreAllMocks(); clearFieldSenders(); });

describe('offline register entry rules', () => {
  it('a register with a required field that needs a live list is not offered offline', () => {
    expect(entrySupported(DEF)).toBe(true);
    expect(entrySupported(HARD)).toBe(false);
    expect(entryProblems(DEF, {})).toEqual(['title']);
    expect(entryProblems(DEF, { title: 'x', qty: 'a' })).toEqual(['qty']);
  });

  it('sends a new entry with the action id as Idempotency-Key, and a change with the version it was read at', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({} as never);
    registerFieldEntrySender();
    const s = memoryStore();
    await enqueue(s, { kind: 'register_entry', groupId: 'reg:new', label: 'P', payload: { siteId: SITE, registerKey: 'procurement', recordData: { title: 'A' } } }, LIM);
    await enqueue(s, { kind: 'register_entry', groupId: 'reg:R-1', label: 'P', payload: { siteId: SITE, registerKey: 'procurement', recordId: 'R-1', baseVersion: 3, recordData: { title: 'B' } } }, LIM);
    const r = await syncOutbox(s, apiSender);
    expect(r.sent).toBe(2);
    expect(post).toHaveBeenCalledWith('/registers/procurement/records', expect.objectContaining({ body: { site_id: SITE, data: { title: 'A' } }, idempotencyKey: expect.any(String) }));
    expect(patch).toHaveBeenCalledWith('/registers/procurement/records/R-1', expect.objectContaining({ version: 3, body: { data: { title: 'B' } } }));
  });

  it('a record someone else changed (412) needs attention, nothing is overwritten and nothing else of that record is sent', async () => {
    vi.spyOn(api, 'patch').mockRejectedValue(new ApiError(412, { type: 'x', title: 'Changed', status: 412, code: 'precondition_failed', detail: 'The record changed.' } as never));
    registerFieldEntrySender();
    const s = memoryStore();
    await enqueue(s, { kind: 'register_entry', groupId: 'reg:R-1', label: 'P', payload: { siteId: SITE, registerKey: 'procurement', recordId: 'R-1', baseVersion: 3, recordData: { title: 'B' } } }, LIM);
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
    expect(pick.querySelectorAll('option')).toHaveLength(2);
    await u.selectOptions(pick, 'procurement');
    await u.click(screen.getByTestId('field-reg-queue'));
    expect(queued).toHaveLength(0);
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    await u.type(screen.getByTestId('reg-field-title'), 'Cement');
    await u.click(screen.getByTestId('field-reg-queue'));
    expect(queued[0]).toMatchObject({ registerKey: 'procurement', data: { title: 'Cement' } });
    expect(queued[0]?.recordId).toBeUndefined();
    await u.selectOptions(screen.getByTestId('field-reg-kind'), 'procurement');
    await u.click(await screen.findByTestId('field-reg-edit'));
    expect(screen.getByTestId('field-reg-editing')).toBeInTheDocument();
    await u.type(screen.getByTestId('reg-field-title'), ' 2');
    await u.click(screen.getByTestId('field-reg-queue'));
    expect(queued[1]).toMatchObject({ recordId: 'R-1', baseVersion: 3, data: { title: 'Old 2' } });
  });
});
