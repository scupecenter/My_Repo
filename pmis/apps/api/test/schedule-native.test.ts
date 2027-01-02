import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  applyFieldMap, conflictDecision, exportScheduleFile, parseProviderPage, parseScheduleFile,
  writeCfb, scheduleDedupeKey, scheduleListPath, verifyScheduleWebhook,
  type ScheduleTask,
} from '../src/integrations/schedule-native';

/** Native MS Project / Primavera P6 formats (migration 9622): XER, P6 XML, Project XML
 *  round-trip; MPP container parsing; field map, conflict policy, dedupe, webhook HMAC. */
const tasks: ScheduleTask[] = [
  { external_id: 'A100', wbs: 'W1', name: 'Design', planned_start: '2026-01-05', planned_finish: '2026-01-20', predecessors: [] },
  { external_id: 'A110', wbs: 'W1.1', name: 'Build & test', planned_start: '2026-01-21', planned_finish: '2026-02-10', predecessors: ['A100'] },
];

describe('schedule native formats (9622)', () => {
  it('P6 XER round-trips tasks, WBS, dates and predecessors', () => {
    const file = exportScheduleFile(tasks, 'p6', 'xer', 'SHAM_P6');
    expect(file.filename).toBe('SHAM_P6.xer');
    const parsed = parseScheduleFile(Buffer.from(file.content), 'p6', 'xer');
    expect(parsed.project_key).toBe('SHAM_P6');
    expect(parsed.tasks).toEqual(tasks);
  });

  it('P6 XML round-trips tasks, dates and relationships', () => {
    const file = exportScheduleFile(tasks, 'p6', 'xml', 'SHAM_P6');
    const parsed = parseScheduleFile(Buffer.from(file.content), 'p6', 'xml');
    expect(parsed.tasks).toEqual(tasks);
  });

  it('MS Project XML round-trips UID identity, WBS, dates and predecessors', () => {
    const msp: ScheduleTask[] = [
      { external_id: '11', wbs: 'W1', name: 'Design', planned_start: '2026-01-05', planned_finish: '2026-01-20', predecessors: [] },
      { external_id: '12', wbs: 'W1.1', name: 'Build', planned_start: '2026-01-21', planned_finish: '2026-02-10', predecessors: ['11'] },
    ];
    const file = exportScheduleFile(msp, 'ms_project', 'xml', 'SHAM_MSP');
    expect(parseScheduleFile(Buffer.from(file.content), 'ms_project', 'xml').tasks).toEqual(msp);
  });

  it('refuses the wrong provider format, XXE and empty files by name', () => {
    expect(() => parseScheduleFile(Buffer.from('ERMHDR'), 'ms_project', 'xer')).toThrow(/Primavera P6/);
    expect(() => parseScheduleFile(Buffer.from('<!DOCTYPE x [<!ENTITY e "x">]><Project><Tasks/></Project>'),
      'ms_project', 'xml')).toThrow(/DOCTYPE/);
    expect(() => exportScheduleFile(tasks, 'ms_project', 'mpp', 'SHAM_MSP')).toThrow(/template/);
    expect(() => parseScheduleFile(Buffer.from('junk'), 'ms_project', 'mpp')).toThrow(/OLE2/);
  });


  it('MPP14 binary round-trips through a Project template (no XML labelled as MPP)', () => {
    // Synthetic MPP14 template with the native layout: Props field map
    // (start 35 @64, finish 36 @68, outline 85 @40), TBkndTask prototype
    // records, TBkndCons, Props14 and CompObj naming MSProject.MPP14.
    const fieldMap = Buffer.alloc(28 * 3);
    ([[35, 64], [36, 68], [85, 40]] as [number, number][]).forEach(([id, off], i) => {
      fieldMap.writeUInt16LE(off, i * 28 + 4);
      fieldMap.writeUInt32LE(0x0b400000 + id, i * 28 + 12);
    });
    const propsEntry = (key: number, data: Buffer): Buffer => {
      const head = Buffer.alloc(12);
      head.writeUInt32LE(data.length, 0); head.writeUInt32LE(key, 4);
      return Buffer.concat([head, data, ...(data.length % 2 ? [Buffer.alloc(1)] : [])]);
    };
    const count = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
    const propsBody = Buffer.concat([
      propsEntry(131092, fieldMap), propsEntry(16777217, count(2)),
      propsEntry(16777221, count(0)), propsEntry(16777220, count(0)), propsEntry(65537, count(0)),
    ]);
    const props = Buffer.concat([Buffer.alloc(16), propsBody]);
    props.writeUInt32LE(props.length - 4, 0); props.writeUInt32LE(props.length - 4, 4);
    const fixed = (records: Buffer[], itemSize: number): { meta: Buffer; data: Buffer } => {
      const data = Buffer.concat(records);
      const meta = Buffer.alloc(16 + records.length * itemSize);
      meta.writeUInt32LE(0xfadfadba, 0); meta.writeUInt32LE(4, 4);
      meta.writeUInt32LE(records.length, 8); meta.writeUInt32LE(data.length, 12);
      let off = 0;
      records.forEach((r, i) => { meta.writeUInt32LE(off, 16 + i * itemSize + 4); off += r.length; });
      return { meta, data };
    };
    const summary = Buffer.alloc(206); summary.writeUInt32LE(0, 0);
    const proto = Buffer.alloc(206); proto.writeUInt32LE(1, 0); proto.writeUInt32LE(1, 4);
    const taskFixed = fixed([summary, proto], 47);
    const varMeta = Buffer.alloc(24); varMeta.writeUInt32LE(0xfadfadba, 0);
    const streams = new Map<string, Buffer>([
      ['\x01CompObj', Buffer.from('Microsoft Project 16.0\0MSProject.MPP14\0', 'latin1')],
      ['Props14', Buffer.alloc(492)],
      ['   114/Props', props],
      ['   114/TBkndTask/FixedMeta', taskFixed.meta],
      ['   114/TBkndTask/FixedData', taskFixed.data],
      ['   114/TBkndTask/VarMeta', varMeta],
      ['   114/TBkndTask/Var2Data', Buffer.alloc(0)],
      ['   114/TBkndCons/FixedMeta', fixed([], 10).meta],
      ['   114/TBkndCons/FixedData', Buffer.alloc(0)],
      ['   114/TBkndCons/VarMeta', varMeta],
      ['   114/TBkndCons/Var2Data', Buffer.alloc(0)],
      ['   214/Props', Buffer.alloc(16)],
    ]);
    const template = writeCfb(streams);
    const msp: ScheduleTask[] = [
      { external_id: '11', wbs: '1', name: 'Design', planned_start: '2026-01-05', planned_finish: '2026-01-20', predecessors: [] },
      { external_id: '12', wbs: '1.1', name: 'Build', planned_start: '2026-01-21', planned_finish: '2026-02-10', predecessors: ['11'] },
    ];
    const file = exportScheduleFile(msp, 'ms_project', 'mpp', 'SHAM_MSP', template);
    expect(file.filename).toBe('SHAM_MSP.mpp');
    const bytes = Buffer.from(file.content_base64!, 'base64');
    expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
    expect(bytes.includes(Buffer.from('<Project'))).toBe(false);
    const parsed = parseScheduleFile(bytes, 'ms_project', 'mpp');
    expect(parsed.format).toBe('mpp');
    expect(parsed.tasks).toEqual(msp);
    // Without the admin template, MPP export refuses by name.
    expect(() => exportScheduleFile(msp, 'ms_project', 'mpp', 'SHAM_MSP')).toThrow(/template/);
    // An MPP12 container is refused by name, never guessed.
    const old = writeCfb(new Map([['\x01CompObj', Buffer.from('MSProject.MPP12\0', 'latin1')]]));
    expect(() => parseScheduleFile(old, 'ms_project', 'mpp')).toThrow(/MPP12/);
  });

  it('custom field map lands mapped values and refuses a missing required source', () => {
    const mapped = applyFieldMap(
      [{ external_id: 'A1', predecessors: [], custom: { site_code: 'TRIPOLI-01' } }],
      [{ source: 'site_code', target: 'local_id', required: true }]);
    expect(mapped[0]?.local_id).toBe('TRIPOLI-01');
    expect(() => applyFieldMap([{ external_id: 'A1', predecessors: [] }],
      [{ source: 'site_code', target: 'local_id', required: true }])).toThrow(/required/);
    expect(() => applyFieldMap(tasks, [{ source: 'x', target: '__proto__' }])).toThrow(/not allowed/);
  });

  it('conflict policy, dedupe key, webhook HMAC and pagination paths', () => {
    expect(conflictDecision('manual', 'v2', 'v1', true)).toBe('conflict');
    expect(conflictDecision('external_wins', 'v2', 'v1', true)).toBe('apply');
    expect(conflictDecision('local_wins', 'v2', 'v1', true)).toBe('skip');
    expect(conflictDecision('manual', 'v1', 'v1', true)).toBe('skip');
    expect(scheduleDedupeKey('p6', 'SHAM_P6', 'webhook', 'd1'))
      .toBe(scheduleDedupeKey('p6', 'SHAM_P6', 'webhook', 'd1'));
    const sig = `sha256=${createHmac('sha256', 'whsec').update('body').digest('hex')}`;
    expect(verifyScheduleWebhook('whsec', 'body', sig)).toBe(true);
    expect(verifyScheduleWebhook('whsec', 'body', 'sha256=00')).toBe(false);
    expect(scheduleListPath('p6', 'SHAM_P6', 2, 50)).toContain('page=2');
    expect(scheduleListPath('ms_project', 'SHAM_MSP', 2, 50)).toContain('$skip=50');
    const page = parseProviderPage('p6',
      [{ Id: 'A1', Name: 'Design', PlannedStartDate: '2026-01-05T08:00:00' }], 1);
    expect(page.hasMore).toBe(true);
    expect(page.tasks[0]?.planned_start).toBe('2026-01-05');
  });
});
