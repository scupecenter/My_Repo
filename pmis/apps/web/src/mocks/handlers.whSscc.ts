// MSW handlers for SSCC pallet labels and scan to receive (contract 0.15.3550). Synthetic only. The rules mirror migration 3550: off by default, scans against the expected packs, close as received or discrepancy.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { WhPallet, WhSsccState } from '@/api/whSscc';
import { guard, problem } from './handlers';

const B = API_BASE;
const DEFAULT: WhSsccState = { version: 0, enabled: false, company_prefix: '', extension_digit: '0', label_size: 'a6', show_contents: true, scan_receive: false, scan_serials: true, scan_cartons: true,
  manual_entry: true, over_scan: 'warn', block_receive_with_gaps: false, updated_at: null, updated_by: null, can_edit: true };
let cfg: WhSsccState = { ...DEFAULT };
const MOVE = '00000000-0000-4000-8000-0000000035a0';
const PALLET = '00000000-0000-4000-8000-0000000035a1';
const EXPECTED = { cartons: ['CT-1', 'CT-2'], serials: ['SN-100', 'SN-101'] };
let pallet: WhPallet = { id: PALLET, movement_id: MOVE, pallet_no: 'P-1', sscc: '003123450000000011', sscc_human: '(00) 0 0312345 000000001 1', gs1: '(00)003123450000000011', sscc_source: 'generated', status: 'expected', label_count: 0,
  doc_no: 'PL-35', cartons: ['CT-1', 'CT-2'], items: [{ item_code: 'CAB-1', name_en: 'Cable', qty: 2, cartons: 2, serial_count: 2 }], scans: { ok: 0, duplicate: 0, unknown: 0 } };
let scans: { kind: string; value: string; result: string }[] = [];
export const resetWhSsccMock = (): void => {
  cfg = { ...DEFAULT }; scans = [];
  pallet = { ...pallet, status: 'expected', label_count: 0, scans: { ok: 0, duplicate: 0, unknown: 0 } };
};
const tag = () => ({ headers: { ETag: `"${cfg.version}"` } });
const progress = () => ({ movement_id: MOVE, pallets: 1, expected: pallet.status === 'expected' ? 1 : 0, received: pallet.status === 'received' ? 1 : 0, discrepancy: pallet.status === 'discrepancy' ? 1 : 0, complete: pallet.status !== 'expected' });
const expected = () => ({ ...EXPECTED, scanned: scans.map((s) => ({ ...s, at: '2026-12-02T10:00:00Z' })) });
const tally = () => { pallet = { ...pallet, scans: { ok: scans.filter((s) => s.result === 'ok').length, duplicate: scans.filter((s) => s.result === 'duplicate').length, unknown: scans.filter((s) => s.result === 'unknown').length } }; };
const off = () => (cfg.enabled ? null : problem(422, 'validation_failed', 'Pallet labels and scanning are off (Settings > Warehouse).'));

export const whSsccHandlers = [
  http.get(`${B}/warehouse/inbound/sscc-settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json(cfg, tag()); }),
  http.put(`${B}/warehouse/inbound/sscc-settings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Partial<WhSsccState> & { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason is needed.');
    if (typeof b.company_prefix !== 'string' || !/^([0-9]{7,10})?$/.test(b.company_prefix)) return problem(422, 'validation_failed', 'The company prefix is empty or 7 to 10 digits.');
    const { reason: _r, ...rest } = b; void _r;
    cfg = { ...cfg, ...rest, version: cfg.version + 1 } as WhSsccState;
    return HttpResponse.json(cfg, tag());
  }),
  http.get(`${B}/warehouse/inbound/receive-worklist`, () => { const g = guard() ?? off(); if (g) return g; return HttpResponse.json({ items: pallet.status === 'expected' ? [{ movement_id: MOVE, doc_no: 'PL-35', progress: progress() }] : [] }); }),
  http.get(`${B}/warehouse/inbound/receipts/:id/pallet-labels`, () => { const g = guard() ?? off(); if (g) return g; return HttpResponse.json({ movement_id: MOVE, doc_no: 'PL-35', size: cfg.label_size, show_contents: cfg.show_contents, items: [pallet] }); }),
  http.post(`${B}/warehouse/inbound/receipts/:id/pallet-labels`, () => { const g = guard() ?? off(); if (g) return g; pallet = { ...pallet, label_count: pallet.label_count + 1 }; return HttpResponse.json({ movement_id: MOVE, doc_no: 'PL-35', size: cfg.label_size, show_contents: cfg.show_contents, items: [pallet] }); }),
  http.get(`${B}/warehouse/inbound/receipts/:id/receive-progress`, () => { const g = guard() ?? off(); if (g) return g; return HttpResponse.json(progress()); }),
  http.get(`${B}/warehouse/inbound/pallet-find`, ({ request }) => {
    const g = guard() ?? off(); if (g) return g;
    const c = (new URL(request.url).searchParams.get('code') ?? '').replace(/[^0-9A-Za-z-]/g, '');
    const hit = [pallet.sscc, '00' + pallet.sscc, pallet.pallet_no, ...EXPECTED.cartons, ...EXPECTED.serials].some((x) => (x ?? '').toLowerCase() === c.toLowerCase());
    return hit ? HttpResponse.json({ ...pallet, found_by: 'sscc', expected: expected() }) : problem(404, 'not_found', 'No such pallet.');
  }),
  http.post(`${B}/warehouse/inbound/pallets/:id/scans`, async ({ request }) => {
    const g = guard() ?? off(); if (g) return g;
    if (!cfg.scan_receive) return problem(422, 'validation_failed', 'Scan to receive is off (Settings > Warehouse).');
    if (pallet.status !== 'expected') return problem(422, 'validation_failed', `This pallet is already closed as ${pallet.status}.`);
    const b = (await request.json()) as { kind: 'pallet' | 'carton' | 'serial'; value: string };
    const list = b.kind === 'carton' ? EXPECTED.cartons : b.kind === 'serial' ? EXPECTED.serials : [pallet.pallet_no, pallet.sscc ?? ''];
    let result = list.some((x) => x.toLowerCase() === b.value.toLowerCase()) ? 'ok' : 'unknown';
    if (result === 'ok' && scans.some((s) => s.kind === b.kind && s.value.toLowerCase() === b.value.toLowerCase() && s.result === 'ok')) result = 'duplicate';
    if (result === 'unknown' && cfg.over_scan === 'block') return problem(422, 'validation_failed', `That ${b.kind} is not on this pallet.`);
    scans.push({ kind: b.kind, value: b.value, result }); tally();
    return HttpResponse.json({ result, pallet, expected: expected() });
  }),
  http.post(`${B}/warehouse/inbound/pallets/:id/receive`, async ({ request }) => {
    const g = guard() ?? off(); if (g) return g;
    const b = (await request.json()) as { accept_gaps?: boolean };
    const ok = (k: string, v: string) => scans.some((s) => s.kind === k && s.value === v && s.result === 'ok');
    const missS = EXPECTED.serials.filter((v) => !ok('serial', v)), missC = EXPECTED.cartons.filter((v) => !ok('carton', v));
    const extra = scans.filter((s) => s.result === 'unknown').length;
    const st = missS.length + missC.length + extra === 0 ? 'received' : 'discrepancy';
    if (st === 'discrepancy' && cfg.block_receive_with_gaps && !b.accept_gaps) return problem(422, 'validation_failed', 'Items are missing or unexpected. Close it with the gaps accepted, or scan the rest.');
    pallet = { ...pallet, status: st };
    return HttpResponse.json({ pallet, missing_serials: missS, missing_cartons: missC, unexpected: extra, receipt: progress() });
  }),
];
