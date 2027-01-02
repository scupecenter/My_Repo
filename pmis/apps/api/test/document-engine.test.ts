import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyMappingOverride, approvalGate, canTransition, cleanCell, closestOptions,
  DOCUMENT_ENGINE_DEFAULTS, findHeaderRow, fold, isTerminal, LEGACY_DOORS, likeness,
  mapColumns, nextRun, normalizeDocumentEngineSettings, parseDay, previewGate,
  rollbackGate, scheduleIntervalHours, summarizeDiff, wizardCleanOptions,
} from '../src/document-lifecycle/document-engine.rules';

const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('document engine lifecycle', () => {
  it('walks generate -> upload -> security -> preview -> approval -> apply -> rollback', () => {
    const path = ['generated', 'uploaded', 'security_checked', 'preview', 'awaiting_approval', 'applying', 'applied', 'rolled_back'] as const;
    for (let i = 1; i < path.length; i += 1) expect(canTransition(path[i - 1]!, path[i]!)).toBe(true);
    expect(isTerminal('rolled_back')).toBe(true);
    expect(isTerminal('exported')).toBe(true);
  });

  it('refuses skipping the security check or the preview', () => {
    expect(canTransition('uploaded', 'applied')).toBe(false);
    expect(canTransition('security_checked', 'applying')).toBe(false);
    expect(canTransition('exported', 'uploaded')).toBe(false);
  });

  it('fronts every legacy door without removing one', () => {
    expect(LEGACY_DOORS.map((d) => d.key)).toEqual([
      'templates', 'import_batches', 'master_import', 'template_mapping',
      'engines', 'exports', 'pmo_exports', 'export_schedules',
    ]);
  });
});

describe('document engine settings', () => {
  it('defaults keep every existing door on', () => {
    const s = normalizeDocumentEngineSettings(null);
    expect(s).toEqual(DOCUMENT_ENGINE_DEFAULTS);
    expect(s.enabled && s.import_enabled && s.export_enabled && s.scheduled_exports_enabled).toBe(true);
  });

  it('clamps numbers to bounds and ignores unknown shapes', () => {
    const s = normalizeDocumentEngineSettings({ max_preview_rows: 99999, mapping_min_score_percent: 1, enabled: 'yes' });
    expect(s.max_preview_rows).toBe(1000);
    expect(s.mapping_min_score_percent).toBe(50);
    expect(s.enabled).toBe(true);
  });
});

describe('document engine schedules', () => {
  const libya = 120;
  it('daily at 08:00 Libya time is 06:00 UTC, strictly after now', () => {
    const rule = { cadence: 'daily' as const, hour: 8, minute: 0, tz_offset_minutes: libya };
    expect(nextRun(rule, new Date('2026-12-23T05:00:00Z')).toISOString()).toBe('2026-12-23T06:00:00.000Z');
    expect(nextRun(rule, new Date('2026-12-23T06:00:00Z')).toISOString()).toBe('2026-12-24T06:00:00.000Z');
  });

  it('weekly lands on the weekday and monthly on the month day', () => {
    // 2026-12-23 is a Wednesday; next Monday (1) is 2026-12-28.
    const weekly = { cadence: 'weekly' as const, hour: 9, minute: 30, weekday: 1, tz_offset_minutes: libya };
    expect(nextRun(weekly, new Date('2026-12-23T00:00:00Z')).toISOString()).toBe('2026-12-28T07:30:00.000Z');
    const monthly = { cadence: 'monthly' as const, hour: 0, minute: 0, month_day: 1, tz_offset_minutes: 0 };
    expect(nextRun(monthly, new Date('2026-12-23T00:00:00Z')).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(scheduleIntervalHours(weekly, new Date('2026-12-23T00:00:00Z'))).toBe(168);
  });
});

describe('mapping wizard (FR-16)', () => {
  const cols = [
    { code: 'site_code', header: 'Site Code', type: 'text' },
    { code: 'region', header: 'Region', type: 'list', options: ['Tripoli', 'Benghazi'] },
    { code: 'visit_date', header: 'Visit Date', type: 'date' },
  ];
  it('matches exact, alias and similar headers once each', () => {
    const items = mapColumns(cols, ['region', 'Site ID', 'visit date '],
      new Map([['site_code', ['Site ID']]]));
    expect(items[0]).toMatchObject({ source: 1, how: 'alias' });
    expect(items[1]).toMatchObject({ source: 0, how: 'exact' });
    expect(items[2]).toMatchObject({ source: 2, how: 'exact' });
  });

  it('leaves a column unmatched below the score floor', () => {
    const items = mapColumns(cols, ['unrelated thing'], new Map(), 0.72);
    expect(items.every((i) => i.source === null)).toBe(true);
    expect(fold('  Site__Code ')).toBe('site code');
    expect(likeness('Site Code', 'site code')).toBe(1);
  });

  it('cleans whitespace, dates, numbers, yes/no and lists with named fixes', () => {
    const opts = { whitespace: true, dates: true, lists: true };
    expect(cleanCell(cols[2]!, ' 23/12/2026 ', opts)).toMatchObject({ value: '2026-12-23', unmatched: false });
    expect(cleanCell({ code: 'n', header: 'N', type: 'number' }, '1,250', opts).value).toBe(1250);
    expect(cleanCell({ code: 'y', header: 'Y', type: 'boolean' }, 'نعم', opts).value).toBe(true);
    expect(cleanCell(cols[1]!, ' tripoli ', opts)).toMatchObject({ value: 'Tripoli', unmatched: false });
    const bad = cleanCell(cols[1]!, 'Misrata', opts);
    expect(bad.unmatched).toBe(true);
    expect(closestOptions('Tripol', cols[1]!.options!)[0]?.option).toBe('Tripoli');
    expect(parseDay('31/02/2026')).toBeNull();
  });
});

describe('preview diff summary', () => {
  it('counts actions and changed cells', () => {
    const s = summarizeDiff([
      { action: 'create', cells: [{ before: null, after: 'a' }] },
      { action: 'update', cells: [{ before: 'a', after: 'b' }, { before: 'x', after: 'x' }] },
      { action: 'unchanged' },
      { action: 'error' },
    ]);
    expect(s).toEqual({ rows: 4, create: 1, update: 1, unchanged: 1, skip: 0, error: 1, changed_cells: 2 });
  });
});

describe('document engine wiring (12703)', () => {
  it('migration and mirror are byte-identical, RLS forced, no PUBLIC policy', () => {
    const mig = read('apps/api/prisma/migrations/12703_document_template_engine/migration.sql');
    const mirror = read('db/sql/12703_document_template_engine.sql');
    expect(mirror).toBe(mig);
    for (const t of ['document_engine_jobs', 'document_engine_schedules', 'document_engine_audit']) {
      expect(mig).toContain(`CREATE TABLE IF NOT EXISTS public.${t}`);
    }
    expect(mig).toContain('FORCE ROW LEVEL SECURITY');
    expect(mig).not.toMatch(/CREATE POLICY[^;]*TO PUBLIC/);
    expect(mig).not.toContain('admin_set_document_engine_settings');
    expect(mig).toContain('admin_save_setting');
    expect(mig).toContain('document_engine_schedules_due');
  });

  it('the service delegates to the existing doors instead of forking them', () => {
    const svc = read('apps/api/src/document-lifecycle/document-engine.service.ts');
    for (const call of ['this.templates.download', 'this.imports.upload', 'this.imports.submit',
      'this.imports.decide', 'this.imports.revert', 'this.masterImport.upload',
      'this.masterImport.apply', 'this.exportDoor.start', 'this.exportDoor.download']) {
      expect(svc).toContain(call);
    }
    // No Excel seed/layout/default is introduced by the engine.
    expect(svc).not.toMatch(/seed|layout.*default/i);
  });
});

describe('import wizard file rules (FR-16)', () => {
  const opts = { whitespace: true, dates: true, lists: true };
  it('scans the first 10 rows for the header row', () => {
    expect(findHeaderRow([[null, ''], ['title'], ['Site ID', 'Region'], ['S1', 'Tripoli']])).toBe(2);
    expect(findHeaderRow([['only'], [null]])).toBe(-1);
    expect(findHeaderRow(Array.from({ length: 11 }, (_, i) => (i === 10 ? ['a', 'b'] : [null])))).toBe(-1);
  });

  it('never maps derived, record_id or info columns, and matches the column code exactly', () => {
    const cols = [
      { code: 'site_code', header: 'Site Code', type: 'text', kind: 'site' },
      { code: 'record_id', header: 'Record', type: 'text', kind: 'record_id' },
      { code: 'calc', header: 'Calc', type: 'number', kind: 'field', derived: true },
    ];
    const items = mapColumns(cols, ['site_code', 'Record', 'Calc'], new Map());
    expect(items[0]).toMatchObject({ source: 0, how: 'exact' });
    expect(items[1]!.source).toBeNull();
    expect(items[2]!.source).toBeNull();
  });

  it('applies the person edited mapping over the proposal', () => {
    const cols = [{ code: 'region', header: 'Region', type: 'list', options: ['Tripoli'] }];
    const proposal = mapColumns(cols, ['Area', 'Region'], new Map());
    expect(proposal[0]!.source).toBe(1);
    expect(applyMappingOverride(proposal, ['Area', 'Region'], new Map([['region', 0]]))[0])
      .toMatchObject({ source: 0, source_header: 'Area' });
    expect(applyMappingOverride(proposal, ['Area', 'Region'], new Map([['region', null]]))[0]!.source).toBeNull();
  });

  it('cleans yes_no, multi-value lists, allow-other and Arabic digits', () => {
    expect(cleanCell({ code: 'y', header: 'Y', type: 'yes_no' }, 'نعم', opts))
      .toMatchObject({ value: 'Yes', unmatched: false });
    expect(cleanCell({ code: 'y', header: 'Y', type: 'yes_no' }, 'maybe', opts).unmatched).toBe(true);
    const multi = { code: 'tags', header: 'Tags', type: 'list', options: ['A', 'B'], multiple: true };
    expect(cleanCell(multi, 'a; b', opts)).toMatchObject({ value: 'A; B', unmatched: false });
    const other = { code: 'region', header: 'Region', type: 'list', options: ['Tripoli'], allow_other: true };
    expect(cleanCell(other, 'Misrata', opts)).toMatchObject({ value: 'Misrata', unmatched: false });
    expect(cleanCell({ code: 'n', header: 'N', type: 'number' }, '١٢٥٠', opts).value).toBe(1250);
    expect(parseDay('٢٣/١٢/٢٠٢٦')).toBe('2026-12-23');
    expect(parseDay('12 Mar 2026')).toBe('2026-03-12');
    expect(parseDay('Mar 12, 2026')).toBe('2026-03-12');
  });

  it('narrows cleanup by the selected fix kinds and the engine switches', () => {
    const s = { cleanup_whitespace: true, cleanup_dates: true, cleanup_lists: false };
    expect(wizardCleanOptions(s, new Set(['date']))).toEqual({ whitespace: false, dates: true, lists: false });
    expect(wizardCleanOptions(s, null)).toEqual({ whitespace: true, dates: true, lists: false });
    expect(wizardCleanOptions(s, new Set())).toEqual({ whitespace: false, dates: false, lists: false });
  });
});

describe('preview, approval and rollback enforcement', () => {
  it('requires a seen preview before submit/apply only while staged', () => {
    const s = { require_preview_before_apply: true };
    expect(previewGate(s, false, 'validated').ok).toBe(false);
    expect(previewGate(s, false, 'previewed').ok).toBe(false);
    expect(previewGate(s, true, 'validated').ok).toBe(true);
    expect(previewGate(s, false, 'in_approval').ok).toBe(true);
    expect(previewGate({ require_preview_before_apply: false }, false, 'validated').ok).toBe(true);
  });

  it('requires approval: no decision from the staged preview, no direct approval', () => {
    const s = { require_approval: true };
    expect(approvalGate(s, 'approve', 'validated').ok).toBe(false);
    expect(approvalGate(s, 'approve', 'in_approval').ok).toBe(true);
    expect(approvalGate(s, 'admin_approve', 'in_approval').ok).toBe(false);
    expect(approvalGate(s, 'approve_directly', 'previewed').ok).toBe(false);
    expect(approvalGate(s, 'reject', 'validated').ok).toBe(true);
    expect(approvalGate({ require_approval: false }, 'admin_approve', 'validated').ok).toBe(true);
  });

  it('enforces the rollback switch and window from the apply time', () => {
    const s = { allow_rollback: true, rollback_window_hours: 24 };
    const applied = new Date('2026-12-22T00:00:00Z');
    expect(rollbackGate(s, applied, new Date('2026-12-22T12:00:00Z')).ok).toBe(true);
    expect(rollbackGate(s, applied, new Date('2026-12-23T00:00:01Z')).ok).toBe(false);
    expect(rollbackGate({ allow_rollback: false, rollback_window_hours: 24 }, applied, applied).ok).toBe(false);
    expect(rollbackGate(s, null, new Date()).ok).toBe(true);
  });
});

describe('import wizard wiring (FR-16)', () => {
  it('the wizard reads a real file behind the guard, aliases from the database, audited', () => {
    const svc = read('apps/api/src/document-lifecycle/document-engine.service.ts');
    for (const needle of [
      "hasGrant(auth, 'templates', 'import')",
      'package guard runs inside the isolated reader',
      'openWorkbook(file',
      'HEADER_SCAN_ROWS = 10',
      'import_aliases FROM register_fields',
      "log_audit_write('import_wizard.analyse'",
      "log_audit_write('import_wizard.file'",
      'this.templates.build(t, t.columns, rows',
      'previewGate(s,', 'approvalGate(s,', 'rollbackGate(s,',
      'markPreview(auth,',
    ]) expect(svc).toContain(needle);
  });

  it('every document-engine route carries @Auth, including wizard, schedules, jobs and audit', () => {
    const ctrl = read('apps/api/src/document-lifecycle/document-engine.controller.ts');
    const handlers = [...ctrl.matchAll(/@(Get|Post|Put|Delete)\('([^']*)'\)/g)];
    expect(handlers.length).toBeGreaterThanOrEqual(23);
    for (const h of handlers) expect(ctrl.slice(h.index, h.index + 400), h[2]).toContain('@Auth() auth');
    expect(ctrl).toContain("@Post('templates/:templateId/wizard')");
  });
});
