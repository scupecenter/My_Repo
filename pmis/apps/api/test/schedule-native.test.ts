import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  applyFieldMap, conflictDecision, exportScheduleFile, parseProviderPage, parseScheduleFile,
  readCfbStreams, scheduleDedupeKey, scheduleListPath, verifyScheduleWebhook,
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
    expect(() => exportScheduleFile(tasks, 'ms_project', 'mpp', 'SHAM_MSP')).toThrow(/Project XML/);
    expect(() => parseScheduleFile(Buffer.from('junk'), 'ms_project', 'mpp')).toThrow(/OLE2/);
  });

  it('parses the MPP compound-file container and an embedded Project XML stream', () => {
    const xml = Buffer.from(exportScheduleFile(
      [{ external_id: '11', wbs: 'W1', name: 'Design', planned_start: '2026-01-05', planned_finish: '2026-01-20', predecessors: [] }],
      'ms_project', 'xml', 'SHAM_MSP').content);
    const sec = 512;
    const buf = Buffer.alloc(512 + sec * 4);
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(buf, 0);
    buf.writeUInt16LE(9, 30); buf.writeUInt16LE(6, 32);
    buf.writeUInt32LE(1, 48); buf.writeUInt32LE(0, 56);
    buf.writeUInt32LE(0xfffffffe, 60); buf.writeUInt32LE(0xfffffffe, 68);
    for (let i = 0; i < 109; i += 1) buf.writeUInt32LE(0xffffffff, 76 + i * 4);
    buf.writeUInt32LE(0, 76);
    [0xfffffffd, 0xfffffffe, 3, 0xfffffffe].forEach((v, i) => buf.writeUInt32LE(v, 512 + i * 4));
    for (let i = 4; i < 128; i += 1) buf.writeUInt32LE(0xffffffff, 512 + i * 4);
    const dir = 512 + sec;
    const entry = (off: number, name: string, type: number, start: number, size: number) => {
      const n = Buffer.from(name, 'utf16le');
      n.copy(buf, dir + off);
      buf.writeUInt16LE(n.length + 2, dir + off + 64);
      buf[dir + off + 66] = type;
      buf.writeUInt32LE(start, dir + off + 116);
      buf.writeBigUInt64LE(BigInt(size), dir + off + 120);
    };
    entry(0, 'Root Entry', 5, 0xfffffffe, 0);
    entry(128, 'ProjectXml', 2, 2, xml.length);
    xml.copy(buf, 512 + sec * 2);
    expect(readCfbStreams(buf).map((s) => s.name)).toEqual(['ProjectXml']);
    const parsed = parseScheduleFile(buf, 'ms_project', 'mpp');
    expect(parsed.format).toBe('mpp');
    expect(parsed.tasks[0]?.external_id).toBe('11');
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
