import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as Xlsx from './workbook';
import {
  ASSET_EXCEL_COLUMNS, assetBookValue, assetTransitionAllowed,
  disposalCandidateReasons, pmNextDue,
} from '../src/assets/assets.rules';
import { AssetsService } from '../src/assets/assets.service';
import { configureExcelSigningSecret } from '../src/imports/excel-identity';

const ID = '11111111-1111-4111-8111-111111111111';
const ACTOR = { userId: '22222222-2222-4222-8222-222222222222' } as never;

function serviceWith(door: (sql: unknown) => Promise<unknown>) {
  const access = { requireModuleView: vi.fn(async () => undefined), hasGrant: vi.fn(async () => true) };
  const db = {
    callJSavepoint: vi.fn(async (_name: string, sql: unknown) => door(sql)),
    auditWrite: vi.fn(async () => undefined),
  };
  const svc = new AssetsService(db as never, access as never);
  return { svc, db, access };
}

describe('asset register rules (999611)', () => {
  it('allows only the legal status transitions', () => {
    expect(assetTransitionAllowed('planned', 'in_service')).toBe(true);
    expect(assetTransitionAllowed('in_service', 'retired')).toBe(true);
    expect(assetTransitionAllowed('retired', 'disposed')).toBe(true);
    expect(assetTransitionAllowed('disposed', 'in_service')).toBe(false);
    expect(assetTransitionAllowed('planned', 'under_maintenance')).toBe(false);
    expect(assetTransitionAllowed('in_service', 'in_service')).toBe(false);
  });

  it('depreciates straight-line to the salvage floor', () => {
    const base = {
      purchaseCost: 12000, salvageValue: 2000, usefulLifeMonths: 60,
      commissionedAt: '2026-01-01',
    };
    expect(assetBookValue({ ...base, today: '2026-01-01' })).toBe(12000);
    expect(assetBookValue({ ...base, today: '2028-07-01' })).toBeCloseTo(7000, -1);
    expect(assetBookValue({ ...base, today: '2040-01-01' })).toBe(2000);
    expect(assetBookValue({ ...base, purchaseCost: null, today: '2028-01-01' })).toBeNull();
  });

  it('moves PM next due from completion or on the fixed grid', () => {
    expect(pmNextDue({ scheduleMode: 'completion', previousDue: '2026-12-01', intervalDays: 90, doneOn: '2026-12-20' })).toBe('2027-03-20');
    expect(pmNextDue({ scheduleMode: 'fixed', previousDue: '2026-12-01', intervalDays: 90, doneOn: '2026-12-20' })).toBe('2027-03-01');
    expect(pmNextDue({ scheduleMode: 'fixed', previousDue: '2026-01-01', intervalDays: 30, doneOn: '2026-12-20' })).toBe('2026-12-27');
  });

  it('names every decommission candidate reason', () => {
    const reasons = disposalCandidateReasons({
      ageYears: 12, condition: 'poor', warrantyEnd: '2020-01-01',
      replacementDue: '2026-01-01', failures: 4, repairCostRatio: 0.7,
      minAgeYears: 10, costRatio: 0.6, today: '2026-12-28',
    });
    expect(reasons).toEqual([
      'age', 'condition', 'warranty_ended', 'repeated_failures',
      'repair_cost', 'replacement_due',
    ]);
    expect(disposalCandidateReasons({
      ageYears: 2, condition: 'good', warrantyEnd: '2030-01-01',
      replacementDue: null, failures: 0, repairCostRatio: null,
      minAgeYears: 10, costRatio: 0.6, today: '2026-12-28',
    })).toEqual([]);
  });

  it('keeps the Excel template columns unique and complete', () => {
    expect(new Set(ASSET_EXCEL_COLUMNS).size).toBe(ASSET_EXCEL_COLUMNS.length);
    for (const col of ['code', 'title_en', 'site_ref', 'serial_no', 'warranty_end', 'purchase_cost']) {
      expect(ASSET_EXCEL_COLUMNS).toContain(col);
    }
  });
});

describe('asset register service doors (999611)', () => {
  it('rejects an illegal transition with 422 before calling the door', async () => {
    const { svc, db } = serviceWith(async () => ({ status: 'disposed' }));
    await expect(
      svc.transition(ACTOR, ID, { to_status: 'in_service', reason: 'bring it back' }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    // one read of the current state, no transition door call
    expect(db.callJSavepoint).toHaveBeenCalledTimes(1);
  });

  it('patches with null meaning unchanged, so warranty_end survives a title edit', async () => {
    const seen: string[] = [];
    const { svc } = serviceWith(async (sql) => {
      seen.push(JSON.stringify(sql));
      return { id: ID, title_en: 'New title', warranty_end: '2028-01-01' };
    });
    const out = await svc.patch(ACTOR, ID, {
      asset: { title_en: 'New title', warranty_end: null },
      reason: 'rename only',
    }) as { warranty_end: string };
    expect(out.warranty_end).toBe('2028-01-01');
    expect(seen[0]).toContain('warranty_end');
  });

  it('requires the assets grant for the matching action', async () => {
    const { svc, access } = serviceWith(async () => ({ items: [] }));
    await svc.list(ACTOR, {});
    expect(access.requireModuleView).toHaveBeenCalledWith(ACTOR, 'assets');
  });
});

describe('asset register signed template (TPL-ASSETS)', () => {
  beforeAll(() => configureExcelSigningSecret('a'.repeat(64)));
  afterAll(() => configureExcelSigningSecret(undefined));

  const upload = (buffer: Buffer) => ({
    buffer, originalname: 'asset-register-template.xlsx',
  }) as never;

  async function reopen(buffer: Buffer): Promise<Xlsx.Workbook> {
    const wb = new Xlsx.Workbook();
    await wb.xlsx.load(buffer);
    return wb;
  }

  it('issues TPL-ASSETS with a signed veryHidden _tpl sheet and the system creator', async () => {
    const { svc } = serviceWith(async () => ({ items: [] }));
    const { buffer } = await svc.template(ACTOR);
    const wb = await reopen(buffer);
    expect(wb.creator).toBe('Telecom ALM');
    expect(wb.getWorksheet('_tpl')?.state).toBe('veryHidden');
    const kv = new Map<string, string>();
    wb.getWorksheet('_tpl')!.eachRow((row) => {
      kv.set(String(row.getCell(1).value ?? ''), String(row.getCell(2).value ?? ''));
    });
    expect(kv.get('template_id')).toBe('TPL-ASSETS');
    expect(kv.get('version')).toBe('1');
    expect(kv.get('identity_signature')).toMatch(/^v[12]\./);
    expect(kv.get('identity_sheets')).toContain('_tpl');
  });

  it('rejects an unsigned workbook before calling the import door', async () => {
    const { svc, db } = serviceWith(async () => ({ imported: 1 }));
    const wb = new Xlsx.Workbook();
    const ws = wb.addWorksheet('Assets');
    ws.addRow(['asset-register-template', '999611']);
    ws.addRow([...ASSET_EXCEL_COLUMNS]);
    ws.addRow(['AST-1', 'Asset 1']);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await expect(
      svc.importWorkbook(ACTOR, upload(buffer), 'asset import test'),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    expect(db.callJSavepoint).not.toHaveBeenCalled();
  });

  it('rejects a signed template whose header row was changed', async () => {
    const { svc, db } = serviceWith(async () => ({ imported: 1 }));
    const { buffer } = await svc.template(ACTOR);
    const wb = await reopen(buffer);
    wb.getWorksheet('Assets')!.getRow(2).getCell(1).value = 'asset_code';
    const changed = Buffer.from(await wb.xlsx.writeBuffer());
    await expect(
      svc.importWorkbook(ACTOR, upload(changed), 'asset import test'),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    expect(db.callJSavepoint).not.toHaveBeenCalled();
  });

  it('imports more than 1000 rows to completion in internal batches of 500', async () => {
    const batchSizes: number[] = [];
    const { svc } = serviceWith(async (sql) => {
      const values = (sql as { values: unknown[] }).values;
      batchSizes.push((JSON.parse(String(values[0])) as unknown[]).length);
      return { imported: batchSizes[batchSizes.length - 1] };
    });
    const { buffer } = await svc.template(ACTOR);
    const wb = await reopen(buffer);
    const ws = wb.getWorksheet('Assets')!;
    // The issued example row plus 1000 filled rows: 1001 in total, over the old cap.
    for (let i = 1; i <= 1000; i++) ws.addRow([`AST-${i}`, `Asset ${i}`]);
    const filled = Buffer.from(await wb.xlsx.writeBuffer());
    const result = await svc.importWorkbook(ACTOR, upload(filled), 'asset import test');
    expect(batchSizes).toEqual([500, 500, 1]);
    expect(result).toMatchObject({ batches: 3, rows: 1001 });
  });
});
