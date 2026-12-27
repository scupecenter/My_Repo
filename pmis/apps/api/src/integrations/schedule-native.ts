import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Native project-schedule file formats (migration 9622): the real exchange
 * formats of Microsoft Project and Oracle Primavera P6, parsed and written
 * here with no third-party code and no network.
 *
 *  - Primavera P6 XER (the tab-delimited %T/%F/%R export) — read and write.
 *  - Primavera P6 XML (APIBusinessObjects) — read and write.
 *  - Microsoft Project XML (MSPDI, the Project XML schema) — read and write.
 *  - Microsoft Project MPP14 (OLE2 Compound File Binary container) — the
 *    container is parsed (header, DIFAT/FAT/miniFAT, directory, streams)
 *    and the binary Project 2010+ record tables (114/TBkndTask + TBkndCons,
 *    offsets from the file's own Props field map) are read directly;
 *    MPP12 and older are refused by name. Binary MPP14 export patches an
 *    admin-supplied template saved by licensed Microsoft Project (unknown
 *    streams preserved byte-for-byte); without a template it is refused by
 *    name and XML is never labelled as MPP.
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

// ------------------------------------------------- MPP14 binary (native)
// Layout per the published dirty-room MPP14 format notes (MS-CFB container;
// project storage "   114" with TBkndTask/TBkndCons tables; each table is
// FixedMeta/FixedData/Fixed2Meta/Fixed2Data/VarMeta/Var2Data; the Props
// stream carries the task field map, key 131092, 28-byte entries whose
// native field id is 0x0B40xxxx). Offsets are always read from the file's
// own field map, never hard-coded. Native ids used: name 14 and WBS 16
// (Var2Data strings), start 35, finish 36, outline level 85 (fixed).
// Timestamps are uint16 tenths-of-a-minute + uint16 days since 1983-12-31.
// Writing is template-and-patch: the admin supplies a near-empty .mpp saved
// by their own licensed Microsoft Project (Settings, mpp_template_base64);
// every stream this writer does not own is kept byte-for-byte and only the
// task/relation/assignment tables and Props counts are rebuilt by cloning
// the template's prototype records. Without a template, MPP export is
// refused by name — XML is never labelled as MPP.

interface CfbEntry { name: string; type: number; start: number; size: number; left: number; right: number; child: number; clsid: Buffer }
interface CfbTree { streams: Map<string, Buffer>; rootClsid: Buffer }

function readCfbTree(bytes: Buffer): CfbTree {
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
  const fatSectorIds: number[] = [];
  for (let i = 0; i < 109; i += 1) { const id = u32(76 + i * 4); if (id < 0xfffffffa) fatSectorIds.push(id); }
  let difat = u32(68);
  for (let guard = 0; difat < 0xfffffffa && guard < 1024; guard += 1) {
    const s = sector(difat);
    for (let i = 0; i < sectorSize / 4 - 1; i += 1) { const id = s.readUInt32LE(i * 4); if (id < 0xfffffffa) fatSectorIds.push(id); }
    difat = s.readUInt32LE(sectorSize - 4);
  }
  const fat: number[] = [];
  for (const id of fatSectorIds) { const s = sector(id); for (let i = 0; i < sectorSize / 4; i += 1) fat.push(s.readUInt32LE(i * 4)); }
  const chain = (start: number, table: number[], read: (id: number) => Buffer): Buffer => {
    const parts: Buffer[] = []; const seen = new Set<number>(); let id = start;
    while (id < 0xfffffffa) {
      if (id >= table.length || seen.has(id)) throw new ScheduleFormatError('The MPP container chain is corrupt.');
      seen.add(id); parts.push(read(id)); id = table[id]!;
    }
    return Buffer.concat(parts);
  };
  const dirBytes = chain(u32(48), fat, sector);
  const entries: CfbEntry[] = [];
  for (let o = 0; o + 128 <= dirBytes.length; o += 128) {
    const nameLen = dirBytes.readUInt16LE(o + 64);
    const name = nameLen >= 2 && nameLen <= 64 ? dirBytes.subarray(o, o + nameLen - 2).toString('utf16le') : '';
    entries.push({
      name, type: dirBytes[o + 66]!,
      left: dirBytes.readUInt32LE(o + 68), right: dirBytes.readUInt32LE(o + 72), child: dirBytes.readUInt32LE(o + 76),
      clsid: Buffer.from(dirBytes.subarray(o + 80, o + 96)),
      start: dirBytes.readUInt32LE(o + 116), size: Number(dirBytes.readBigUInt64LE(o + 120)),
    });
  }
  const root = entries.find((e) => e.type === 5);
  const miniStream = root && root.size > 0 ? chain(root.start, fat, sector).subarray(0, root.size) : Buffer.alloc(0);
  const miniFatBytes = u32(60) < 0xfffffffa ? chain(u32(60), fat, sector) : Buffer.alloc(0);
  const miniFat: number[] = [];
  for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) miniFat.push(miniFatBytes.readUInt32LE(i));
  const streamData = (e: CfbEntry): Buffer => {
    if (e.size === 0) return Buffer.alloc(0);
    if (e.size > MAX_BYTES) throw new ScheduleFormatError('An MPP stream is larger than 25 MB.');
    const data = e.size < miniCutoff
      ? chain(e.start, miniFat, (id) => {
          const start = id * miniSectorSize;
          if (start + miniSectorSize > miniStream.length) throw new ScheduleFormatError('The MPP mini stream is truncated.');
          return miniStream.subarray(start, start + miniSectorSize);
        }).subarray(0, e.size)
      : chain(e.start, fat, sector).subarray(0, e.size);
    return Buffer.from(data);
  };
  const streams = new Map<string, Buffer>();
  const walk = (id: number, prefix: string, guard: Set<number>): void => {
    if (id >= entries.length || guard.has(id)) return;
    guard.add(id);
    const e = entries[id]!;
    walk(e.left, prefix, guard);
    const path = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.type === 2) streams.set(path, streamData(e));
    if (e.type === 1) walk(e.child, path, guard);
    walk(e.right, prefix, guard);
  };
  if (root) walk(root.child, '', new Set());
  return { streams, rootClsid: root ? root.clsid : Buffer.alloc(16) };
}

/** Writes an OLE2 compound file (512-byte sectors, mini stream for <4096) holding the given streams. */
export function writeCfb(streams: Map<string, Buffer>, rootClsid?: Buffer): Buffer {
  interface Node { name: string; type: number; data: Buffer; children: Node[] }
  const rootNode: Node = { name: 'Root Entry', type: 5, data: Buffer.alloc(0), children: [] };
  for (const [path, data] of [...streams.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const parts = path.split('/');
    let cur = rootNode;
    for (const part of parts.slice(0, -1)) {
      let next = cur.children.find((c) => c.name === part && c.type === 1);
      if (!next) { next = { name: part, type: 1, data: Buffer.alloc(0), children: [] }; cur.children.push(next); }
      cur = next;
    }
    cur.children.push({ name: parts[parts.length - 1]!, type: 2, data, children: [] });
  }
  const flat: Node[] = [];
  const collect = (n: Node): void => { flat.push(n); n.children.forEach(collect); };
  collect(rootNode);
  const indexOf = new Map<Node, number>(flat.map((n, i) => [n, i]));
  // Directory sibling tree: balanced BST by (name length, upper-case name), the MS-CFB ordering.
  const cmp = (a: Node, b: Node): number => (a.name.length - b.name.length)
    || (a.name.toUpperCase() < b.name.toUpperCase() ? -1 : a.name.toUpperCase() > b.name.toUpperCase() ? 1 : 0);
  const link = new Map<Node, { left: number; right: number; child: number }>();
  const buildTree = (nodes: Node[]): number => {
    if (!nodes.length) return 0xffffffff;
    const sorted = [...nodes].sort(cmp);
    const mid = Math.floor(sorted.length / 2);
    const node = sorted[mid]!;
    const left = buildTree(sorted.slice(0, mid));
    const right = buildTree(sorted.slice(mid + 1));
    const child = node.children.length ? buildTree(node.children) : 0xffffffff;
    link.set(node, { left, right, child });
    return indexOf.get(node)!;
  };
  buildTree([rootNode]);
  const SEC = 512; const MINI = 64; const CUTOFF = 4096;
  const miniParts: Buffer[] = []; const miniFat: number[] = [];
  const starts = new Map<Node, number>();
  for (const n of flat) {
    if (n.type !== 2 || n.data.length === 0 || n.data.length >= CUTOFF) continue;
    starts.set(n, miniFat.length);
    const count = Math.ceil(n.data.length / MINI);
    for (let i = 0; i < count; i += 1) {
      const chunk = Buffer.alloc(MINI);
      n.data.copy(chunk, 0, i * MINI, Math.min(n.data.length, (i + 1) * MINI));
      miniParts.push(chunk);
      miniFat.push(i === count - 1 ? 0xfffffffe : miniFat.length + 1);
    }
  }
  const miniStream = Buffer.concat(miniParts);
  const sectors: Buffer[] = [];
  const fat: number[] = [];
  const addChain = (data: Buffer): number => {
    if (!data.length) return 0xfffffffe;
    const first = sectors.length;
    const count = Math.ceil(data.length / SEC);
    for (let i = 0; i < count; i += 1) {
      const chunk = Buffer.alloc(SEC);
      data.copy(chunk, 0, i * SEC, Math.min(data.length, (i + 1) * SEC));
      sectors.push(chunk);
      fat.push(i === count - 1 ? 0xfffffffe : first + i + 1);
    }
    return first;
  };
  for (const n of flat) {
    if (n.type === 2 && n.data.length >= CUTOFF) starts.set(n, addChain(n.data));
  }
  const rootStart = addChain(miniStream);
  const miniFatStart = miniFat.length
    ? addChain(Buffer.concat(miniFat.map((v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; })))
    : 0xfffffffe;
  const dir = Buffer.alloc(Math.ceil(flat.length / 4) * SEC);
  flat.forEach((n, i) => {
    const o = i * 128;
    const name = Buffer.from(n.name, 'utf16le');
    name.copy(dir, o);
    dir.writeUInt16LE(name.length + 2, o + 64);
    dir[o + 66] = n.type; dir[o + 67] = 1;
    const l = link.get(n) ?? { left: 0xffffffff, right: 0xffffffff, child: 0xffffffff };
    dir.writeUInt32LE(l.left, o + 68); dir.writeUInt32LE(l.right, o + 72); dir.writeUInt32LE(l.child, o + 76);
    if (n.type === 5 && rootClsid && rootClsid.length === 16) rootClsid.copy(dir, o + 80);
    dir.writeUInt32LE(n.type === 5 ? rootStart : (starts.get(n) ?? 0xfffffffe), o + 116);
    dir.writeBigUInt64LE(BigInt(n.type === 5 ? miniStream.length : n.data.length), o + 120);
  });
  const dirStart = addChain(dir);
  const fatCount = Math.ceil((sectors.length + Math.ceil((sectors.length + 128) / 128)) / 128);
  const fatStart = sectors.length;
  for (let i = 0; i < fatCount; i += 1) { sectors.push(Buffer.alloc(SEC)); fat.push(0xfffffffd); }
  const fatBuf = Buffer.alloc(fatCount * SEC, 0xff);
  fat.forEach((v, i) => fatBuf.writeUInt32LE(v, i * 4));
  fatBuf.copy(sectors[fatStart]!, 0, 0, SEC);
  for (let i = 1; i < fatCount; i += 1) fatBuf.copy(sectors[fatStart + i]!, 0, i * SEC, (i + 1) * SEC);
  const header = Buffer.alloc(SEC);
  CFB_SIGNATURE.copy(header, 0);
  header.writeUInt16LE(0x003e, 24); header.writeUInt16LE(3, 26); header.writeUInt16LE(0xfffe, 28);
  header.writeUInt16LE(9, 30); header.writeUInt16LE(6, 32);
  header.writeUInt32LE(fatCount, 44); header.writeUInt32LE(dirStart, 48);
  header.writeUInt32LE(CUTOFF, 56); header.writeUInt32LE(miniFatStart, 60);
  header.writeUInt32LE(miniFat.length ? Math.ceil(miniFat.length * 4 / SEC) : 0, 64);
  header.writeUInt32LE(0xfffffffe, 68); header.writeUInt32LE(0, 72);
  for (let i = 0; i < 109; i += 1) header.writeUInt32LE(i < fatCount ? fatStart + i : 0xffffffff, 76 + i * 4);
  return Buffer.concat([header, ...sectors]);
}

interface PropsEntry { key: number; type: number; data: Buffer }
function parseProps(buf: Buffer): PropsEntry[] {
  const out: PropsEntry[] = [];
  let o = 16;
  while (o + 12 <= buf.length) {
    const size = buf.readUInt32LE(o); const key = buf.readUInt32LE(o + 4); const type = buf.readUInt32LE(o + 8);
    if (o + 12 + size > buf.length) break;
    out.push({ key, type, data: Buffer.from(buf.subarray(o + 12, o + 12 + size)) });
    o += 12 + size + (size % 2);
  }
  return out;
}
function buildProps(entries: PropsEntry[], template: Buffer): Buffer {
  const parts: Buffer[] = [Buffer.from(template.subarray(0, 16))];
  for (const e of entries) {
    const head = Buffer.alloc(12);
    head.writeUInt32LE(e.data.length, 0); head.writeUInt32LE(e.key, 4); head.writeUInt32LE(e.type, 8);
    parts.push(head, e.data);
    if (e.data.length % 2) parts.push(Buffer.alloc(1));
  }
  const buf = Buffer.concat(parts);
  buf.writeUInt32LE(buf.length - 4, 0); buf.writeUInt32LE(buf.length - 4, 4);
  buf.writeUInt16LE(entries.length, 12);
  return buf;
}
interface FieldMapEntry { index: number; fixedOffset: number; nativeId: number; category: number; block: number }
function parseFieldMap(data: Buffer): FieldMapEntry[] {
  const out: FieldMapEntry[] = [];
  let block = 0; let prev = -1;
  for (let o = 0, i = 0; o + 28 <= data.length; o += 28, i += 1) {
    const fixedOffset = data.readUInt16LE(o + 4);
    if (fixedOffset !== 0xffff && prev >= 0 && fixedOffset < prev) block = 1;
    if (fixedOffset !== 0xffff) prev = fixedOffset;
    out.push({ index: i, fixedOffset, nativeId: data.readUInt32LE(o + 12) & 0xffff, category: data.readUInt16LE(o + 20), block });
  }
  return out;
}
interface FixedTable { meta: Buffer; data: Buffer; itemSize: number; records: Buffer[]; metaItems: Buffer[] }
function parseFixed(meta: Buffer | undefined, data: Buffer | undefined): FixedTable {
  const empty: FixedTable = { meta: Buffer.alloc(0), data: Buffer.alloc(0), itemSize: 0, records: [], metaItems: [] };
  if (!meta || !data || meta.length < 16) return empty;
  const count = meta.readUInt32LE(8);
  if (count === 0 || count > MAX_TASKS * 4) return { ...empty, meta, data };
  const itemSize = Math.floor((meta.length - 16) / count);
  if (itemSize < 8) return { ...empty, meta, data };
  const offsets: number[] = []; const metaItems: Buffer[] = [];
  for (let i = 0; i < count; i += 1) {
    const item = meta.subarray(16 + i * itemSize, 16 + (i + 1) * itemSize);
    metaItems.push(Buffer.from(item));
    offsets.push(item.readUInt32LE(4));
  }
  const records = offsets.map((off, i) => {
    const end = i + 1 < offsets.length ? offsets[i + 1]! : data.length;
    return Buffer.from(data.subarray(Math.min(off, data.length), Math.max(off, Math.min(end, data.length))));
  });
  return { meta, data, itemSize, records, metaItems };
}
function buildFixed(template: FixedTable, records: Buffer[], metaItems: Buffer[]): { meta: Buffer; data: Buffer } {
  const data = Buffer.concat(records);
  const itemSize = template.itemSize || 47;
  const meta = Buffer.alloc(16 + records.length * itemSize);
  meta.writeUInt32LE(0xfadfadba, 0); meta.writeUInt32LE(4, 4);
  meta.writeUInt32LE(records.length, 8); meta.writeUInt32LE(data.length, 12);
  let off = 0;
  records.forEach((rec, i) => {
    const item = Buffer.alloc(itemSize);
    (metaItems[i] ?? template.metaItems[0] ?? Buffer.alloc(itemSize)).copy(item, 0, 0, itemSize);
    item.writeUInt32LE(off, 4);
    item.copy(meta, 16 + i * itemSize);
    off += rec.length;
  });
  return { meta, data };
}
function parseVar(meta: Buffer | undefined, data: Buffer | undefined): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  if (!meta || !data || meta.length < 24) return out;
  const count = meta.readUInt32LE(8);
  for (let i = 0; i < count && 24 + i * 12 + 12 <= meta.length; i += 1) {
    const o = 24 + i * 12;
    const uid = meta.readUInt32LE(o); const off = meta.readUInt32LE(o + 4);
    const field = meta.readUInt16LE(o + 8);
    if (off + 4 > data.length) continue;
    const size = data.readUInt32LE(off);
    if (off + 4 + size > data.length) continue;
    out.set(`${uid}:${field}`, Buffer.from(data.subarray(off + 4, off + 4 + size)));
  }
  return out;
}
function buildVar(entries: { uid: number; field: number; data: Buffer }[]): { meta: Buffer; data: Buffer } {
  const sorted = [...entries].sort((a, b) => a.uid - b.uid || a.field - b.field);
  const dataParts: Buffer[] = []; const meta = Buffer.alloc(24 + sorted.length * 12);
  let off = 0;
  sorted.forEach((e, i) => {
    const head = Buffer.alloc(4); head.writeUInt32LE(e.data.length);
    dataParts.push(head, e.data);
    const o = 24 + i * 12;
    meta.writeUInt32LE(e.uid, o); meta.writeUInt32LE(off, o + 4);
    meta.writeUInt16LE(e.field, o + 8); meta.writeUInt16LE(0x0b40, o + 10);
    off += 4 + e.data.length;
  });
  const data = Buffer.concat(dataParts);
  meta.writeUInt32LE(0xfadfadba, 0); meta.writeUInt32LE(sorted.length, 8); meta.writeUInt32LE(data.length, 20);
  return { meta, data };
}
const mppDate = (rec: Buffer, off: number): string | undefined => {
  if (off + 4 > rec.length) return undefined;
  const days = rec.readUInt16LE(off + 2);
  if (rec.readUInt32LE(off) === 0xffffffff || days === 0) return undefined;
  const d = new Date(Date.UTC(1983, 11, 31) + days * 86400000);
  return d.toISOString().slice(0, 10);
};
function writeMppDate(rec: Buffer, off: number, iso: string | undefined): void {
  if (off + 4 > rec.length) return;
  if (!iso) { rec.writeUInt32LE(0xffffffff, off); return; }
  const days = Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1983, 11, 31)) / 86400000);
  rec.writeUInt16LE(8 * 600, off); // 08:00 in tenths of a minute
  rec.writeUInt16LE(days, off + 2);
}
const varString = (b: Buffer | undefined): string | undefined => {
  if (!b) return undefined;
  const s = b.toString('utf16le').replace(/\0+$/, '').trim();
  return s || undefined;
};

/** Parses a binary MPP14 file (Project 2010+) from its native record tables. */
export function parseMpp14(bytes: Buffer): ParsedSchedule {
  const { streams } = readCfbTree(bytes);
  const comp = streams.get('\x01CompObj');
  if (comp) {
    const text = comp.toString('latin1');
    const m = /MSProject\.MPP(\d+)/.exec(text);
    if (m && m[1] !== '14') {
      throw new ScheduleFormatError(`This is an MPP${m[1]} file; only MPP14 (Microsoft Project 2010 and later) is read. Export Project XML instead. Nothing was applied.`);
    }
  }
  const base = '   114';
  const propsBuf = streams.get(`${base}/Props`);
  const taskFixed = parseFixed(streams.get(`${base}/TBkndTask/FixedMeta`), streams.get(`${base}/TBkndTask/FixedData`));
  if (!propsBuf || !taskFixed.records.length) {
    throw new ScheduleFormatError('This MPP file carries no MPP14 task table (   114/TBkndTask); nothing was applied.');
  }
  const fieldMapEntry = parseProps(propsBuf).find((e) => e.key === 131092);
  const fieldMap = fieldMapEntry ? parseFieldMap(fieldMapEntry.data) : [];
  const offsetOf = (nativeId: number): number => {
    const e = fieldMap.find((f) => f.nativeId === nativeId && f.block === 0 && f.fixedOffset !== 0xffff);
    return e ? e.fixedOffset : -1;
  };
  const startOff = offsetOf(35); const finishOff = offsetOf(36);
  const vars = parseVar(streams.get(`${base}/TBkndTask/VarMeta`), streams.get(`${base}/TBkndTask/Var2Data`));
  const cons = parseFixed(streams.get(`${base}/TBkndCons/FixedMeta`), streams.get(`${base}/TBkndCons/FixedData`));
  const preds = new Map<number, string[]>();
  for (const rec of cons.records) {
    if (rec.length < 12) continue;
    const pred = rec.readUInt32LE(4); const succ = rec.readUInt32LE(8);
    if (!pred || !succ || pred >= 0xffff0000 || succ >= 0xffff0000) continue;
    preds.set(succ, [...(preds.get(succ) ?? []), String(pred)]);
  }
  const tasks: ScheduleTask[] = [];
  for (const rec of taskFixed.records) {
    if (rec.length < 8) continue;
    const uid = rec.readUInt32LE(0);
    if (uid === 0 || uid >= 0xffff0000) continue;
    const name = varString(vars.get(`${uid}:14`));
    if (!name) continue;
    tasks.push({
      external_id: String(uid),
      wbs: clean(varString(vars.get(`${uid}:16`)), 100),
      name: clean(name, 300),
      planned_start: startOff >= 0 ? mppDate(rec, startOff) : undefined,
      planned_finish: finishOff >= 0 ? mppDate(rec, finishOff) : undefined,
      predecessors: preds.get(uid) ?? [],
    });
    if (tasks.length > MAX_TASKS) throw new ScheduleFormatError(`The MPP file has more than ${MAX_TASKS} tasks.`);
  }
  if (!tasks.length) throw new ScheduleFormatError('The MPP14 file contains no named tasks; nothing was applied.');
  return { provider: 'ms_project', format: 'mpp', project_key: null, tasks };
}

/**
 * Writes a binary MPP14 file by patching an admin-supplied Project template:
 * unknown streams are preserved byte-for-byte, task/relation records are
 * cloned from the template prototypes and patched through its field map.
 */
export function writeMpp14(tasks: ScheduleTask[], projectKey: string, template: Buffer): Buffer {
  const { streams, rootClsid } = readCfbTree(template);
  const base = '   114';
  const propsBuf = streams.get(`${base}/Props`);
  const taskFixed = parseFixed(streams.get(`${base}/TBkndTask/FixedMeta`), streams.get(`${base}/TBkndTask/FixedData`));
  const taskFixed2 = parseFixed(streams.get(`${base}/TBkndTask/Fixed2Meta`), streams.get(`${base}/TBkndTask/Fixed2Data`));
  if (!propsBuf || !taskFixed.records.length) {
    throw new ScheduleFormatError('The MPP template carries no MPP14 task table; save a near-empty project from Microsoft Project and upload it as the template in Settings.');
  }
  const props = parseProps(propsBuf);
  const fieldMapEntry = props.find((e) => e.key === 131092);
  const fieldMap = fieldMapEntry ? parseFieldMap(fieldMapEntry.data) : [];
  const offsetOf = (nativeId: number): number => {
    const e = fieldMap.find((f) => f.nativeId === nativeId && f.block === 0 && f.fixedOffset !== 0xffff);
    return e ? e.fixedOffset : -1;
  };
  const startOff = offsetOf(35); const finishOff = offsetOf(36); const outlineOff = offsetOf(85);
  const uidOf = new Map<string, number>();
  tasks.forEach((t, i) => {
    const n = Number(t.external_id);
    uidOf.set(t.external_id, Number.isInteger(n) && n > 0 && n < 0xffff0000 ? n : i + 1);
  });
  const protoIdx = taskFixed.records.findIndex((r) => r.length >= 64 && r.readUInt32LE(0) > 0 && r.readUInt32LE(0) < 0xffff0000);
  const proto = taskFixed.records[protoIdx >= 0 ? protoIdx : 0]!;
  const protoMeta = taskFixed.metaItems[protoIdx >= 0 ? protoIdx : 0];
  const summaryIdx = taskFixed.records.findIndex((r) => r.length >= 8 && r.readUInt32LE(0) === 0);
  const records: Buffer[] = []; const metaItems: Buffer[] = [];
  const varEntries: { uid: number; field: number; data: Buffer }[] = [];
  const guidFor = (seed: string): Buffer => createHash('md5').update(`mpp14:${projectKey}:${seed}`).digest();
  const pushTask = (uid: number, id: number, t: ScheduleTask | null): void => {
    const rec = Buffer.from(summaryIdx >= 0 && uid === 0 ? taskFixed.records[summaryIdx]! : proto);
    rec.writeUInt32LE(uid, 0);
    if (rec.length >= 8) rec.writeUInt32LE(id, 4);
    if (startOff >= 0) writeMppDate(rec, startOff, t?.planned_start);
    if (finishOff >= 0) writeMppDate(rec, finishOff, t?.planned_finish);
    if (outlineOff >= 0 && outlineOff + 2 <= rec.length) {
      const level = uid === 0 ? 0 : Math.max(1, (t?.wbs ?? '').split('.').filter(Boolean).length || 1);
      rec.writeUInt16LE(level, outlineOff);
    }
    records.push(rec);
    metaItems.push(Buffer.from(protoMeta ?? Buffer.alloc(taskFixed.itemSize || 47)));
    const name = uid === 0 ? projectKey : (t?.name ?? t?.external_id ?? String(uid));
    varEntries.push({ uid, field: 14, data: Buffer.from(`${name}\0`, 'utf16le') });
    if (t?.wbs) varEntries.push({ uid, field: 16, data: Buffer.from(`${t.wbs}\0`, 'utf16le') });
  };
  pushTask(0, 0, null);
  tasks.forEach((t, i) => pushTask(uidOf.get(t.external_id)!, i + 1, t));
  const taskBuilt = buildFixed(taskFixed, records, metaItems);
  streams.set(`${base}/TBkndTask/FixedMeta`, taskBuilt.meta);
  streams.set(`${base}/TBkndTask/FixedData`, taskBuilt.data);
  const varBuilt = buildVar(varEntries);
  streams.set(`${base}/TBkndTask/VarMeta`, varBuilt.meta);
  streams.set(`${base}/TBkndTask/Var2Data`, varBuilt.data);
  if (taskFixed2.records.length) {
    const proto2 = taskFixed2.records[Math.min(protoIdx >= 0 ? protoIdx : 0, taskFixed2.records.length - 1)]!;
    const recs2 = records.map((rec, i) => {
      const r = Buffer.from(proto2);
      if (r.length >= 16) guidFor(`task:${rec.readUInt32LE(0)}`).copy(r, 0);
      if (r.length >= 24) r.writeDoubleLE(i, 16);
      return r;
    });
    const built2 = buildFixed(taskFixed2, recs2, recs2.map(() => taskFixed2.metaItems[0] ?? Buffer.alloc(taskFixed2.itemSize || 92)));
    streams.set(`${base}/TBkndTask/Fixed2Meta`, built2.meta);
    streams.set(`${base}/TBkndTask/Fixed2Data`, built2.data);
  }
  const consFixed = parseFixed(streams.get(`${base}/TBkndCons/FixedMeta`), streams.get(`${base}/TBkndCons/FixedData`));
  const consFixed2 = parseFixed(streams.get(`${base}/TBkndCons/Fixed2Meta`), streams.get(`${base}/TBkndCons/Fixed2Data`));
  const relations: { pred: number; succ: number }[] = [];
  for (const t of tasks) for (const p of t.predecessors) {
    if (uidOf.has(p)) relations.push({ pred: uidOf.get(p)!, succ: uidOf.get(t.external_id)! });
  }
  const consProto = consFixed.records.find((r) => r.length >= 20) ?? Buffer.alloc(20);
  const consRecords = relations.map((rel, i) => {
    const rec = Buffer.from(consProto);
    rec.writeUInt32LE(i + 1, 0); rec.writeUInt32LE(rel.pred, 4); rec.writeUInt32LE(rel.succ, 8);
    if (rec.length >= 14) rec.writeUInt16LE(1, 12); // FS
    return rec;
  });
  const consBuilt = buildFixed(
    { ...consFixed, itemSize: consFixed.itemSize || 10 },
    consRecords, consRecords.map(() => consFixed.metaItems[0] ?? Buffer.alloc(10)));
  streams.set(`${base}/TBkndCons/FixedMeta`, consBuilt.meta);
  streams.set(`${base}/TBkndCons/FixedData`, consBuilt.data);
  const consVar = buildVar([]);
  streams.set(`${base}/TBkndCons/VarMeta`, consVar.meta);
  streams.set(`${base}/TBkndCons/Var2Data`, consVar.data);
  if (consFixed2.records.length) {
    const proto2 = consFixed2.records[0]!;
    const recs2 = relations.map((rel) => {
      const r = Buffer.from(proto2);
      if (r.length >= 48) {
        guidFor(`link:${rel.pred}:${rel.succ}`).copy(r, 0);
        guidFor(`task:${rel.pred}`).copy(r, 16);
        guidFor(`task:${rel.succ}`).copy(r, 32);
      }
      return r;
    });
    const built2 = buildFixed(consFixed2, recs2, recs2.map(() => consFixed2.metaItems[0] ?? Buffer.alloc(consFixed2.itemSize || 9)));
    streams.set(`${base}/TBkndCons/Fixed2Meta`, built2.meta);
    streams.set(`${base}/TBkndCons/Fixed2Data`, built2.data);
  }
  // Empty assignments: the template's phantom assignment records would
  // override the written task durations in Project.
  const assnFixed = parseFixed(streams.get(`${base}/TBkndAssn/FixedMeta`), streams.get(`${base}/TBkndAssn/FixedData`));
  if (assnFixed.meta.length) {
    const empty = buildFixed({ ...assnFixed, itemSize: assnFixed.itemSize || 34 }, [], []);
    streams.set(`${base}/TBkndAssn/FixedMeta`, empty.meta);
    streams.set(`${base}/TBkndAssn/FixedData`, empty.data);
    const assnVar = buildVar([]);
    streams.set(`${base}/TBkndAssn/VarMeta`, assnVar.meta);
    streams.set(`${base}/TBkndAssn/Var2Data`, assnVar.data);
  }
  const setCount = (key: number, value: number): void => {
    const e = props.find((p) => p.key === key);
    if (e && e.data.length >= 4) e.data.writeUInt32LE(value, 0);
  };
  setCount(16777217, records.length);
  setCount(16777221, relations.length);
  setCount(16777220, 0);
  setCount(65537, varBuilt.data.length);
  streams.set(`${base}/Props`, buildProps(props, propsBuf));
  return writeCfb(streams, rootClsid);
}

/** Parses an MPP file: binary MPP14 record tables, never embedded-XML guessing. */
export function parseMpp(bytes: Buffer): ParsedSchedule {
  return parseMpp14(bytes);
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
  mppTemplate?: Buffer,
): { filename: string; content_type: string; content: string; content_base64?: string } {
  if (format === 'xer') {
    if (provider !== 'p6') throw new ScheduleFormatError('XER belongs to Primavera P6, not Microsoft Project.');
    return { filename: `${projectKey}.xer`, content_type: 'text/plain', content: exportXer(tasks, projectKey) };
  }
  if (format === 'mpp') {
    if (provider !== 'ms_project') throw new ScheduleFormatError('MPP belongs to Microsoft Project, not Primavera P6.');
    if (!mppTemplate?.length) {
      throw new ScheduleFormatError(
        'Binary MPP export needs the admin MPP template: save a near-empty project from your licensed Microsoft Project and upload it in Settings (mpp_template_base64). Nothing was exported; XML is never labelled as MPP.');
    }
    const bytes = writeMpp14(tasks, projectKey, mppTemplate);
    return { filename: `${projectKey}.mpp`, content_type: 'application/vnd.ms-project', content: '', content_base64: bytes.toString('base64') };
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
