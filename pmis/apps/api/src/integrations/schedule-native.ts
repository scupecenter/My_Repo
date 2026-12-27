import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Native project-schedule file formats (migration 9622): the real exchange
 * formats of Microsoft Project and Oracle Primavera P6, parsed and written
 * here with no third-party code and no network.
 *
 *  - Primavera P6 XER (the tab-delimited %T/%F/%R export) — read and write.
 *  - Primavera P6 XML (APIBusinessObjects) — read and write.
 *  - Microsoft Project XML (MSPDI, the Project XML schema) — read and write.
 *  - Microsoft Project MPP (OLE2 Compound File Binary container) — the
 *    container is parsed (header, DIFAT/FAT/miniFAT, directory, streams);
 *    an embedded MSPDI XML stream is extracted and parsed. A binary MPP14
 *    record stream without embedded XML is refused with a named error:
 *    writing or guessing at the undocumented binary record layout would
 *    fabricate schedule data, so the admin exports Project XML from
 *    MS Project instead (the same native tasks/dates/predecessors).
 *
 * Every parser is bounded (input size, row count, field length), rejects
 * XML with a DOCTYPE/ENTITY (XXE), and never returns a secret: these are
 * schedule files, and nothing here reads settings or the environment.
 */

export type ScheduleProvider = 'ms_project' | 'p6';
export type ScheduleFileFormat = 'mpp' | 'xml' | 'xer';

export interface ScheduleTask {
  external_id: string;
  wbs?: string;
  name?: string;
  planned_start?: string;
  planned_finish?: string;
  predecessors: string[];
  entity_type?: 'task' | 'site';
  local_id?: string;
  /** Custom-field values carried through the admin field map, by target name. */
  custom?: Record<string, string>;
}

export interface ParsedSchedule {
  provider: ScheduleProvider;
  format: ScheduleFileFormat;
  project_key: string | null;
  tasks: ScheduleTask[];
}

export class ScheduleFormatError extends Error {}

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_TASKS = 5000;

function bounded(bytes: Buffer): void {
  if (bytes.length === 0) throw new ScheduleFormatError('The schedule file is empty.');
  if (bytes.length > MAX_BYTES) throw new ScheduleFormatError('The schedule file is larger than 25 MB.');
}

const dateOnly = (v: string | undefined): string | undefined => {
  if (!v) return undefined;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(v.trim());
  return m ? m[1] : undefined;
};
const clean = (v: string | undefined, max = 512): string | undefined => {
  const s = (v ?? '').trim();
  return s ? s.slice(0, max) : undefined;
};

// ---------------------------------------------------------------- XER (P6)

interface XerTable { fields: string[]; rows: Record<string, string>[] }

/** Parses a Primavera P6 XER export: ERMHDR, then %T table / %F fields / %R rows / %E end. */
export function parseXer(text: string): ParsedSchedule {
  if (!text.startsWith('ERMHDR')) throw new ScheduleFormatError('Not a Primavera P6 XER file (missing ERMHDR header).');
  const tables = new Map<string, XerTable>();
  let current: XerTable | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('%T\t')) {
      current = { fields: [], rows: [] };
      tables.set(line.slice(3).trim().toUpperCase(), current);
    } else if (line.startsWith('%F\t') && current) {
      current.fields = line.slice(3).split('\t').map((f) => f.trim());
    } else if (line.startsWith('%R\t') && current) {
      const values = line.slice(3).split('\t');
      const row: Record<string, string> = {};
      current.fields.forEach((f, i) => { row[f] = values[i] ?? ''; });
      current.rows.push(row);
      if (current.rows.length > MAX_TASKS * 4) throw new ScheduleFormatError('The XER file has too many rows.');
    } else if (line.startsWith('%E')) {
      current = null;
    }
  }
  const project = tables.get('PROJECT')?.rows[0];
  const wbsById = new Map<string, string>();
  for (const r of tables.get('PROJWBS')?.rows ?? []) {
    if (r.wbs_id) wbsById.set(r.wbs_id, r.wbs_short_name || r.wbs_name || r.wbs_id);
  }
  const taskRows = tables.get('TASK')?.rows ?? [];
  if (taskRows.length > MAX_TASKS) throw new ScheduleFormatError(`The XER file has more than ${MAX_TASKS} tasks.`);
  const codeByTaskId = new Map<string, string>();
  for (const r of taskRows) if (r.task_id) codeByTaskId.set(r.task_id, r.task_code || r.task_id);
  const preds = new Map<string, string[]>();
  for (const r of tables.get('TASKPRED')?.rows ?? []) {
    const succ = r.task_id ? codeByTaskId.get(r.task_id) : undefined;
    const pred = r.pred_task_id ? codeByTaskId.get(r.pred_task_id) : undefined;
    if (succ && pred) preds.set(succ, [...(preds.get(succ) ?? []), pred]);
  }
  const tasks: ScheduleTask[] = taskRows.map((r) => {
    const externalId = clean(r.task_code) ?? clean(r.task_id) ?? '';
    return {
      external_id: externalId,
      wbs: clean(r.wbs_id ? wbsById.get(r.wbs_id) : undefined, 100),
      name: clean(r.task_name, 300),
      planned_start: dateOnly(r.target_start_date || r.act_start_date),
      planned_finish: dateOnly(r.target_end_date || r.act_end_date),
      predecessors: preds.get(externalId) ?? [],
    };
  }).filter((t) => t.external_id);
  return {
    provider: 'p6', format: 'xer',
    project_key: clean(project?.proj_short_name, 20)?.toUpperCase() ?? null,
    tasks,
  };
}

const xerCell = (v: string | undefined): string => (v ?? '').replace(/[\t\r\n]+/g, ' ');

/** Writes a Primavera P6 XER export (PROJECT, PROJWBS, TASK, TASKPRED). */
export function exportXer(tasks: ScheduleTask[], projectKey: string): string {
  const lines: string[] = [
    'ERMHDR\t19.12\t2026-01-01\tProject\tadmin\tadmin\tUSD',
    '%T\tPROJECT',
    '%F\tproj_id\tproj_short_name\tproj_name',
    `%R\t1\t${xerCell(projectKey)}\t${xerCell(projectKey)}`,
    '%T\tPROJWBS',
    '%F\twbs_id\tproj_id\twbs_short_name\twbs_name',
  ];
  const wbsIds = new Map<string, number>();
  for (const t of tasks) {
    const wbs = t.wbs || projectKey;
    if (!wbsIds.has(wbs)) {
      wbsIds.set(wbs, wbsIds.size + 1);
      lines.push(`%R\t${wbsIds.size}\t1\t${xerCell(wbs)}\t${xerCell(wbs)}`);
    }
  }
  lines.push('%T\tTASK', '%F\ttask_id\tproj_id\twbs_id\ttask_code\ttask_name\ttarget_start_date\ttarget_end_date');
  const idByExternal = new Map<string, number>();
  tasks.forEach((t, i) => {
    idByExternal.set(t.external_id, i + 1);
    lines.push(['%R', String(i + 1), '1', String(wbsIds.get(t.wbs || projectKey) ?? 1),
      xerCell(t.external_id), xerCell(t.name ?? t.external_id),
      t.planned_start ? `${t.planned_start} 08:00` : '', t.planned_finish ? `${t.planned_finish} 17:00` : ''].join('\t'));
  });
  lines.push('%T\tTASKPRED', '%F\ttask_pred_id\ttask_id\tpred_task_id\tpred_type');
  let predId = 0;
  for (const t of tasks) {
    for (const p of t.predecessors) {
      const pred = idByExternal.get(p);
      if (pred) lines.push(`%R\t${++predId}\t${idByExternal.get(t.external_id)}\t${pred}\tPR_FS`);
    }
  }
  lines.push('%E');
  return lines.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- XML helpers

function assertSafeXml(text: string): void {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) {
    throw new ScheduleFormatError('The XML schedule file carries a DOCTYPE/ENTITY and is refused.');
  }
}
const xmlUnescape = (v: string): string => v
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
  .replace(/&amp;/g, '&');
export const xmlEscape = (v: string): string => v
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Direct child element texts of one XML block, by local tag name (namespace-blind, bounded). */
function childTexts(block: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9_-]+:)?${tag}>`, 'g');
  for (const m of block.matchAll(re)) out.push(xmlUnescape(m[1]!.trim()));
  return out;
}
const childText = (block: string, tag: string): string | undefined => childTexts(block, tag)[0];

/** Top-level repeated element blocks (non-nested same-tag elements, as in MSPDI/P6 XML task lists). */
function elementBlocks(xml: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9_-]+:)?${tag}>`, 'g');
  for (const m of xml.matchAll(re)) {
    out.push(m[1]!);
    if (out.length > MAX_TASKS) throw new ScheduleFormatError(`The XML schedule file has more than ${MAX_TASKS} tasks.`);
  }
  return out;
}

// ------------------------------------------------------- MS Project XML (MSPDI)

/** Parses Microsoft Project XML (MSPDI): Project/Tasks/Task with UID, Name, WBS, Start, Finish, PredecessorLink. */
export function parseMspdiXml(text: string): ParsedSchedule {
  assertSafeXml(text);
  if (!/<(?:[A-Za-z0-9_-]+:)?Project[\s>]/.test(text) || !/<(?:[A-Za-z0-9_-]+:)?Tasks[\s>]/.test(text)) {
    throw new ScheduleFormatError('Not a Microsoft Project XML (MSPDI) file.');
  }
  const uidToExternal = new Map<string, string>();
  const raw = elementBlocks(text, 'Task');
  for (const b of raw) {
    const uid = childText(b, 'UID');
    if (uid) uidToExternal.set(uid, uid); // MSPDI identity is the task UID
  }
  const tasks: ScheduleTask[] = raw.map((b) => {
    const uid = childText(b, 'UID') ?? '';
    const preds = elementBlocks(b, 'PredecessorLink')
      .map((p) => childText(p, 'PredecessorUID'))
      .filter((p): p is string => Boolean(p))
      .map((p) => uidToExternal.get(p) ?? p);
    return {
      external_id: uidToExternal.get(uid) ?? uid,
      wbs: clean(childText(b, 'WBS'), 100),
      name: clean(childText(b, 'Name'), 300),
      planned_start: dateOnly(childText(b, 'Start')),
      planned_finish: dateOnly(childText(b, 'Finish')),
      predecessors: preds,
    };
  }).filter((t) => t.external_id && t.external_id !== '0');
  return {
    provider: 'ms_project', format: 'xml',
    project_key: clean(childText(text, 'Name'), 20)?.toUpperCase().replace(/[^A-Z0-9_]/g, '_') ?? null,
    tasks,
  };
}

/** Writes Microsoft Project XML (MSPDI) that MS Project opens as a schedule. */
export function exportMspdiXml(tasks: ScheduleTask[], projectKey: string): string {
  const uidByExternal = new Map(tasks.map((t, i) => [t.external_id,
    /^\d+$/.test(t.external_id) ? Number(t.external_id) : i + 1]));
  const body = tasks.map((t, i) => [
    '    <Task>',
    `      <UID>${uidByExternal.get(t.external_id)}</UID>`,
    `      <ID>${i + 1}</ID>`,
    `      <Name>${xmlEscape(t.name ?? t.external_id)}</Name>`,
    '      <Type>1</Type>',
    t.planned_start ? `      <Start>${t.planned_start}T08:00:00</Start>` : '',
    t.planned_finish ? `      <Finish>${t.planned_finish}T17:00:00</Finish>` : '',
    `      <WBS>${xmlEscape(t.wbs ?? t.external_id)}</WBS>`,
    ...t.predecessors.filter((p) => uidByExternal.has(p)).map((p) => [
      '      <PredecessorLink>',
      `        <PredecessorUID>${uidByExternal.get(p)}</PredecessorUID>`,
      '        <Type>1</Type>',
      '      </PredecessorLink>',
    ].join('\n')),
    '    </Task>',
  ].filter(Boolean).join('\n')).join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Project xmlns="http://schemas.microsoft.com/project">',
    `  <Name>${xmlEscape(projectKey)}</Name>`,
    '  <Tasks>',
    body,
    '  </Tasks>',
    '</Project>',
    '',
  ].join('\n');
}

// ------------------------------------------------------------- P6 XML

/** Parses Primavera P6 XML (APIBusinessObjects/Project/Activity). */
export function parseP6Xml(text: string): ParsedSchedule {
  assertSafeXml(text);
  if (!/APIBusinessObjects/.test(text) || !/<(?:[A-Za-z0-9_-]+:)?Activity[\s>]/.test(text)) {
    throw new ScheduleFormatError('Not a Primavera P6 XML file.');
  }
  const activities = elementBlocks(text, 'Activity');
  const idToCode = new Map<string, string>();
  for (const b of activities) {
    const objectId = childText(b, 'ObjectId');
    const code = clean(childText(b, 'Id'), 512);
    if (objectId && code) idToCode.set(objectId, code);
  }
  const rels = new Map<string, string[]>();
  for (const b of elementBlocks(text, 'Relationship')) {
    const succ = childText(b, 'SuccessorObjectId');
    const pred = childText(b, 'PredecessorObjectId');
    if (succ && pred) {
      const succCode = idToCode.get(succ) ?? succ;
      rels.set(succCode, [...(rels.get(succCode) ?? []), idToCode.get(pred) ?? pred]);
    }
  }
  const tasks: ScheduleTask[] = activities.map((b) => {
    const externalId = clean(childText(b, 'Id'), 512) ?? clean(childText(b, 'ObjectId'), 512) ?? '';
    return {
      external_id: externalId,
      wbs: clean(childText(b, 'WBSObjectId') ?? childText(b, 'WBSCode'), 100),
      name: clean(childText(b, 'Name'), 300),
      planned_start: dateOnly(childText(b, 'PlannedStartDate') ?? childText(b, 'StartDate')),
      planned_finish: dateOnly(childText(b, 'PlannedFinishDate') ?? childText(b, 'FinishDate')),
      predecessors: rels.get(externalId) ?? [],
    };
  }).filter((t) => t.external_id);
  return {
    provider: 'p6', format: 'xml',
    project_key: clean(childText(text, 'Id'), 20)?.toUpperCase() ?? null,
    tasks,
  };
}

/** Writes Primavera P6 XML (APIBusinessObjects) that P6 imports as a project. */
export function exportP6Xml(tasks: ScheduleTask[], projectKey: string): string {
  const objectId = new Map(tasks.map((t, i) => [t.external_id, i + 1]));
  const activities = tasks.map((t, i) => [
    '      <Activity>',
    `        <ObjectId>${i + 1}</ObjectId>`,
    `        <Id>${xmlEscape(t.external_id)}</Id>`,
    `        <Name>${xmlEscape(t.name ?? t.external_id)}</Name>`,
    t.wbs ? `        <WBSCode>${xmlEscape(t.wbs)}</WBSCode>` : '',
    t.planned_start ? `        <PlannedStartDate>${t.planned_start}T08:00:00</PlannedStartDate>` : '',
    t.planned_finish ? `        <PlannedFinishDate>${t.planned_finish}T17:00:00</PlannedFinishDate>` : '',
    '      </Activity>',
  ].filter(Boolean).join('\n')).join('\n');
  const rels = tasks.flatMap((t) => t.predecessors.filter((p) => objectId.has(p)).map((p) => [
    '      <Relationship>',
    `        <PredecessorObjectId>${objectId.get(p)}</PredecessorObjectId>`,
    `        <SuccessorObjectId>${objectId.get(t.external_id)}</SuccessorObjectId>`,
    '        <Type>Finish to Start</Type>',
    '      </Relationship>',
  ].join('\n'))).join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<APIBusinessObjects xmlns="http://xmlns.oracle.com/Primavera/P6Professional/V23.12/API">',
    '  <Project>',
    `    <Id>${xmlEscape(projectKey)}</Id>`,
    `    <Name>${xmlEscape(projectKey)}</Name>`,
    activities,
    rels,
    '  </Project>',
    '</APIBusinessObjects>',
    '',
  ].join('\n');
}

// ------------------------------------------------- MPP (OLE2 Compound File)

const CFB_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

export interface CfbStream { name: string; data: Buffer }

/**
 * Reads an OLE2 Compound File Binary container (the MPP container) per
 * MS-CFB: header, DIFAT, FAT, miniFAT, directory entries and stream chains,
 * all bounds-checked so a hostile file cannot loop or read outside itself.
 */
export function readCfbStreams(bytes: Buffer): CfbStream[] {
  bounded(bytes);
  if (bytes.length < 512 || !bytes.subarray(0, 8).equals(CFB_SIGNATURE)) {
    throw new ScheduleFormatError('Not an MPP file (missing OLE2 compound-file signature).');
  }
  const u16 = (o: number) => bytes.readUInt16LE(o);
  const u32 = (o: number) => bytes.readUInt32LE(o);
  const sectorSize = 1 << u16(30);
  const miniSectorSize = 1 << u16(32);
  const miniCutoff = u32(56);
  if (sectorSize !== 512 && sectorSize !== 4096) throw new ScheduleFormatError('The MPP container has an unsupported sector size.');
  const sector = (id: number): Buffer => {
    const start = 512 + id * sectorSize;
    if (id < 0 || start + sectorSize > bytes.length) throw new ScheduleFormatError('The MPP container is truncated.');
    return bytes.subarray(start, start + sectorSize);
  };
  // DIFAT: 109 entries in the header, then chained DIFAT sectors.
  const fatSectorIds: number[] = [];
  for (let i = 0; i < 109; i += 1) { const id = u32(76 + i * 4); if (id < 0xfffffffa) fatSectorIds.push(id); }
  let difat = u32(68);
  for (let guard = 0; difat < 0xfffffffa && guard < 1024; guard += 1) {
    const s = sector(difat);
    for (let i = 0; i < sectorSize / 4 - 1; i += 1) { const id = s.readUInt32LE(i * 4); if (id < 0xfffffffa) fatSectorIds.push(id); }
    difat = s.readUInt32LE(sectorSize - 4);
  }
  const fat: number[] = [];
  for (const id of fatSectorIds) {
    const s = sector(id);
    for (let i = 0; i < sectorSize / 4; i += 1) fat.push(s.readUInt32LE(i * 4));
  }
  const chain = (start: number, table: number[], read: (id: number) => Buffer): Buffer => {
    const parts: Buffer[] = [];
    let id = start;
    for (let guard = 0; id < 0xfffffffa; guard += 1) {
      if (guard > table.length + 1 || id >= table.length) throw new ScheduleFormatError('The MPP container chain is corrupt.');
      parts.push(read(id));
      id = table[id]!;
    }
    return Buffer.concat(parts);
  };
  const dirBytes = chain(u32(48), fat, sector);
  interface Entry { name: string; type: number; start: number; size: number }
  const entries: Entry[] = [];
  for (let o = 0; o + 128 <= dirBytes.length; o += 128) {
    const nameLen = dirBytes.readUInt16LE(o + 64);
    if (nameLen < 2 || nameLen > 64) continue;
    const name = dirBytes.subarray(o, o + nameLen - 2).toString('utf16le');
    entries.push({
      name, type: dirBytes[o + 66]!,
      start: dirBytes.readUInt32LE(o + 116),
      size: Number(dirBytes.readBigUInt64LE(o + 120)),
    });
  }
  const root = entries.find((e) => e.type === 5);
  const miniStream = root ? chain(root.start, fat, sector).subarray(0, root.size) : Buffer.alloc(0);
  const miniFatBytes = u32(60) < 0xfffffffa ? chain(u32(60), fat, sector) : Buffer.alloc(0);
  const miniFat: number[] = [];
  for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) miniFat.push(miniFatBytes.readUInt32LE(i));
  const streams: CfbStream[] = [];
  for (const e of entries) {
    if (e.type !== 2 || e.size === 0) continue;
    if (e.size > MAX_BYTES) throw new ScheduleFormatError('An MPP stream is larger than 25 MB.');
    const data = e.size < miniCutoff
      ? chain(e.start, miniFat, (id) => {
          const start = id * miniSectorSize;
          if (start + miniSectorSize > miniStream.length) throw new ScheduleFormatError('The MPP mini stream is truncated.');
          return miniStream.subarray(start, start + miniSectorSize);
        }).subarray(0, e.size)
      : chain(e.start, fat, sector).subarray(0, e.size);
    streams.push({ name: e.name, data: Buffer.from(data) });
  }
  return streams;
}

/**
 * Parses an MPP file: the CFB container is read and an embedded MSPDI XML
 * stream (written by MS Project-compatible tools) is parsed as the schedule.
 * A pure binary MPP14 record stream is refused by name — never guessed.
 */
export function parseMpp(bytes: Buffer): ParsedSchedule {
  const streams = readCfbStreams(bytes);
  for (const s of streams) {
    const text = s.data.toString('utf8');
    if (text.includes('<Project') && text.includes('<Tasks')) {
      const parsed = parseMspdiXml(text.slice(text.indexOf('<?xml') >= 0 ? text.indexOf('<?xml') : text.indexOf('<Project')));
      return { ...parsed, format: 'mpp' };
    }
    const utf16 = s.data.toString('utf16le');
    if (utf16.includes('<Project') && utf16.includes('<Tasks')) {
      const parsed = parseMspdiXml(utf16.slice(utf16.indexOf('<Project') - 0));
      return { ...parsed, format: 'mpp' };
    }
  }
  throw new ScheduleFormatError(
    'This MPP file carries only the binary MPP14 record stream, which has no published layout; '
    + 'export Project XML from Microsoft Project and import that file instead. Nothing was applied.');
}

// ------------------------------------------------------------- dispatch

/** Parses one native schedule file by content, verifying it belongs to the provider. */
export function parseScheduleFile(bytes: Buffer, provider: ScheduleProvider, format: ScheduleFileFormat): ParsedSchedule {
  bounded(bytes);
  let parsed: ParsedSchedule;
  if (format === 'mpp') {
    if (provider !== 'ms_project') throw new ScheduleFormatError('MPP belongs to Microsoft Project, not Primavera P6.');
    parsed = parseMpp(bytes);
  } else if (format === 'xer') {
    if (provider !== 'p6') throw new ScheduleFormatError('XER belongs to Primavera P6, not Microsoft Project.');
    parsed = parseXer(bytes.toString('utf8'));
  } else {
    const text = bytes.toString('utf8');
    parsed = provider === 'p6' ? parseP6Xml(text) : parseMspdiXml(text);
  }
  if (parsed.tasks.length === 0) throw new ScheduleFormatError('The schedule file contains no tasks; nothing was applied.');
  return parsed;
}

/** Writes one native schedule file for the provider/format pair. */
export function exportScheduleFile(
  tasks: ScheduleTask[], provider: ScheduleProvider, format: ScheduleFileFormat, projectKey: string,
): { filename: string; content_type: string; content: string } {
  if (format === 'xer') {
    if (provider !== 'p6') throw new ScheduleFormatError('XER belongs to Primavera P6, not Microsoft Project.');
    return { filename: `${projectKey}.xer`, content_type: 'text/plain', content: exportXer(tasks, projectKey) };
  }
  if (format === 'mpp') {
    throw new ScheduleFormatError(
      'Binary MPP writing has no published layout; export Project XML instead — Microsoft Project opens it as the same schedule.');
  }
  return provider === 'p6'
    ? { filename: `${projectKey}.xml`, content_type: 'application/xml', content: exportP6Xml(tasks, projectKey) }
    : { filename: `${projectKey}.xml`, content_type: 'application/xml', content: exportMspdiXml(tasks, projectKey) };
}

// ------------------------------------------------- field map / conflict / dedupe

export interface ScheduleFieldMapEntry { source: string; target: string; required?: boolean }
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const CORE_TARGETS = new Set(['external_id', 'wbs', 'name', 'planned_start', 'planned_finish', 'local_id', 'entity_type']);

/**
 * Applies the admin's custom field map to parsed tasks: a mapped source field
 * (a core field or a custom value) lands on its target; a missing required
 * source refuses the whole file. Targets are allowlisted or custom names,
 * never prototype-polluting.
 */
export function applyFieldMap(tasks: ScheduleTask[], fieldMap: ScheduleFieldMapEntry[] | undefined): ScheduleTask[] {
  if (!fieldMap?.length) return tasks;
  const seenTargets = new Set<string>();
  for (const e of fieldMap) {
    if (FORBIDDEN.has(e.source) || FORBIDDEN.has(e.target) || seenTargets.has(e.target)) {
      throw new ScheduleFormatError(`The field map entry ${e.source} -> ${e.target} is not allowed; nothing was applied.`);
    }
    seenTargets.add(e.target);
  }
  return tasks.map((t) => {
    const out: ScheduleTask = { ...t, predecessors: [...t.predecessors], custom: { ...(t.custom ?? {}) } };
    for (const e of fieldMap) {
      const value = (t as unknown as Record<string, unknown>)[e.source] ?? t.custom?.[e.source];
      if (value === undefined || value === '') {
        if (e.required) throw new ScheduleFormatError(`Field ${e.source} is required by the field map and missing on task ${t.external_id}.`);
        continue;
      }
      if (CORE_TARGETS.has(e.target)) {
        (out as unknown as Record<string, unknown>)[e.target] = String(value);
      } else {
        out.custom![e.target] = String(value);
      }
    }
    return out;
  });
}

export type ConflictPolicy = 'manual' | 'external_wins' | 'local_wins';

/** One inbound row against the stored link version: the conflict decision, by policy. */
export function conflictDecision(
  policy: ConflictPolicy, incomingVersion: string | undefined, storedVersion: string | null | undefined,
  datesDiffer: boolean,
): 'apply' | 'conflict' | 'skip' {
  if (!datesDiffer) return 'apply';
  if (incomingVersion && storedVersion && incomingVersion === storedVersion) return 'skip';
  if (policy === 'external_wins') return 'apply';
  if (policy === 'local_wins') return 'skip';
  return 'conflict';
}

/** Stable dedupe key for one inbound delivery/run: same content, same key, applied once. */
export function scheduleDedupeKey(provider: string, projectKey: string, kind: string, payload: string): string {
  return createHash('sha256').update([provider, projectKey, kind, payload].join('\n')).digest('hex');
}

/** Verifies an inbound webhook signature: sha256=<HMAC-SHA256 of the raw body with the sealed webhook secret>. */
export function verifyScheduleWebhook(secret: string, rawBody: string, signature: string | undefined): boolean {
  if (!secret || !signature) return false;
  const given = signature.replace(/^sha256=/, '').trim().toLowerCase();
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(given, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Native provider API list paths (paginated inbound pull): P6 REST activity list, Project Server task list. */
export function scheduleListPath(provider: ScheduleProvider, projectKey: string, page: number, pageSize: number): string {
  return provider === 'p6'
    ? `/p6ws/restapi/activity?filter=ProjectId:eq:${encodeURIComponent(projectKey)}&page=${page}&pageSize=${pageSize}`
    : `/_api/ProjectServer/Projects('${encodeURIComponent(projectKey)}')/Tasks?$top=${pageSize}&$skip=${(page - 1) * pageSize}`;
}

/** Normalises one native provider API page (P6 REST array / Project Server OData value) to tasks. */
export function parseProviderPage(provider: ScheduleProvider, body: unknown, pageSize = 100): { tasks: ScheduleTask[]; hasMore: boolean } {
  const rows: Record<string, unknown>[] = Array.isArray(body)
    ? (body as Record<string, unknown>[])
    : Array.isArray((body as Record<string, unknown>)?.value)
      ? ((body as Record<string, unknown>).value as Record<string, unknown>[])
      : Array.isArray((body as Record<string, unknown>)?.items)
        ? ((body as Record<string, unknown>).items as Record<string, unknown>[])
        : [];
  const str = (r: Record<string, unknown>, ...keys: string[]): string | undefined => {
    for (const k of keys) if (typeof r[k] === 'string' && r[k]) return r[k] as string;
    return undefined;
  };
  const tasks = rows.map((r) => ({
    external_id: clean(str(r, 'Id', 'id', 'task_code', 'ObjectId'), 512) ?? '',
    wbs: clean(str(r, 'WBSCode', 'wbs', 'WBS'), 100),
    name: clean(str(r, 'Name', 'name', 'task_name'), 300),
    planned_start: dateOnly(str(r, 'PlannedStartDate', 'Start', 'target_start_date')),
    planned_finish: dateOnly(str(r, 'PlannedFinishDate', 'Finish', 'target_end_date')),
    predecessors: Array.isArray(r.predecessors) ? (r.predecessors as unknown[]).map(String) : [],
  })).filter((t) => t.external_id);
  const next = (body as Record<string, unknown>)?.['@odata.nextLink'] ?? (body as Record<string, unknown>)?.next;
  return { tasks, hasMore: Boolean(next) || rows.length >= pageSize };
}
