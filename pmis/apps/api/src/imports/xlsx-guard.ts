import { excelSecuritySettings, type ExcelSecuritySettings } from './excel-security';
import { inflateRawSync } from 'node:zlib';
import { strFromU8, strToU8, zipSync } from 'fflate';

/**
 * Safety checks on an uploaded workbook before any library parses it (file upload safety, owner-answers-2026-11-04.md "Approved templates only"):
 * it must be a plain OOXML workbook (.xlsx), never a macro-enabled one (.xlsm, a renamed file with a VBA project), and it must not expand to
 * an unreasonable size (zip bomb). The zip directory is read by hand, so a hostile file never reaches the parser first.
 */
type GuardReject = 'not_xlsx' | 'macros_not_allowed' | 'size_or_rows_exceeded';

/** The limits one guard run enforces; defaults are the Excel security settings (item 8). */
export type GuardLimits = Partial<Pick<ExcelSecuritySettings,
  'max_file_bytes' | 'max_uncompressed_bytes' | 'max_entries' | 'max_sheets' |
  'max_rows_per_sheet' | 'max_columns_per_sheet' | 'max_cell_chars' | 'max_cells_total'>>;

export interface GuardResult {
  ok: boolean;
  reason?: GuardReject;
  detail?: string;
}

interface Entry {
  name: string;
  compressed: number;
  size: number;
  method: number;
  offset: number;
  flags: number;
}

const MAX_ENTRIES = 500;
/** The default budget of the unzipped workbook; the Excel security setting raises or lowers it from the settings screen. */
export const MAX_UNCOMPRESSED_BYTES = 40 * 1024 * 1024;
/** The uncompressed budget is the Excel security setting (item 8): the settings screen governs it, an environment value no longer widens it past what an admin saved. */
export const maxUncompressedBytes = (setting?: number): number => {
  if (setting !== undefined && setting > 0) return Math.floor(setting);
  const stored = excelSecuritySettings().max_uncompressed_bytes;
  return stored > 0 ? stored : MAX_UNCOMPRESSED_BYTES;
};
const MAX_RATIO = 200;

function readDirectory(buf: Buffer, maxEntries: number = MAX_ENTRIES): Entry[] | null {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) return null;
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  // one disk only, and no zip64 locator in front of the end record: Excel never writes either, and another parser could read them differently
  if (buf.readUInt16LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 6) !== 0 || buf.readUInt16LE(eocd + 8) !== buf.readUInt16LE(eocd + 10)) return null;
  if (eocd >= 20 && buf.readUInt32LE(eocd - 20) === 0x07064b50) return null;
  if (eocd + 22 + buf.readUInt16LE(eocd + 20) !== buf.length) return null; // nothing trailing the end record
  const count = buf.readUInt16LE(eocd + 10);
  const dirSize = buf.readUInt32LE(eocd + 12);
  const dirOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || dirOffset === 0xffffffff || dirSize === 0xffffffff) return null; // zip64: not produced by Excel for a data template
  if (count > maxEntries || dirOffset + dirSize !== eocd) return null;
  const out: Entry[] = [];
  let p = dirOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return null;
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    if (p + 46 + nameLen > buf.length) return null;
    out.push({ name: buf.toString('utf8', p + 46, p + 46 + nameLen), compressed, size, method, offset, flags });
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (p !== dirOffset + dirSize) return null;
  return out;
}

function readSmall(buf: Buffer, e: Entry): string | null {
  if (e.size > 1024 * 1024 || e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50) return null;
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  const raw = buf.subarray(start, start + e.compressed);
  try {
    return (e.method === 0 ? raw : e.method === 8 ? inflateRawSync(raw, { maxOutputLength: 2 * 1024 * 1024 }) : null)?.toString('utf8') ?? null;
  } catch {
    return null;
  }
}

/** The real inflated size of an entry, inflating at most `budget` bytes; 'too_big' past it, -1 when it cannot be read. */
function realSize(buf: Buffer, e: Entry, budget: number): number | 'too_big' {
  if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50) return -1;
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  if (start + e.compressed > buf.length) return -1;
  const raw = buf.subarray(start, start + e.compressed);
  if (e.method === 0) return raw.length;
  if (e.method !== 8) return -1;
  try {
    return inflateRawSync(raw, { maxOutputLength: Math.max(1, budget) }).length;
  } catch (err) {
    return (err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' ? 'too_big' : -1;
  }
}

/** Anything in the package that can run or pull code or data from outside. */
const FORBIDDEN_PARTS = [/vbaproject/i, /^xl\/macrosheets\//i, /^xl\/dialogsheets\//i, /^xl\/activex\//i, /^xl\/embeddings\//i, /^xl\/externallinks\//i, /^xl\/ctrlprops\//i, /^xl\/vbaprojectsignature/i];

/**
 * The local header must describe the same part as the central directory: another ZIP reader that
 * trusts the local header (name, method, sizes) must never see a different package than the guard
 * checked. Encrypted entries and entries whose data overlaps the central directory are refused.
 * A data-descriptor entry (flag bit 3, written by streaming writers) may carry zero local sizes.
 */
function localHeaderAgrees(buf: Buffer, e: Entry): boolean {
  if (e.flags & 0x1) return false; // encrypted
  if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50) return false;
  const flags = buf.readUInt16LE(e.offset + 6);
  const method = buf.readUInt16LE(e.offset + 8);
  const compressed = buf.readUInt32LE(e.offset + 18);
  const size = buf.readUInt32LE(e.offset + 22);
  const nameLen = buf.readUInt16LE(e.offset + 26);
  const extraLen = buf.readUInt16LE(e.offset + 28);
  if (flags !== e.flags || method !== e.method) return false;
  if (!(flags & 0x8) && (compressed !== e.compressed || size !== e.size)) return false;
  const nameStart = e.offset + 30;
  if (nameStart + nameLen + extraLen + e.compressed > buf.length) return false;
  if (buf.toString('utf8', nameStart, nameStart + nameLen) !== e.name) return false;
  return true;
}

/** One XML attribute value, single- or double-quoted, with any spacing around `=`; undefined when absent. */
function attrVal(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name.replace(':', '\\:')}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? (m[1] ?? m[2]) : undefined;
}

export function guardXlsx(fileName: string, buf: Buffer, limits: GuardLimits = {}): GuardResult {
  const cfg = { ...excelSecuritySettings(), ...limits };
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.xlsm') || lower.endsWith('.xlsb') || lower.endsWith('.xls') || lower.endsWith('.xltm')) {
    return { ok: false, reason: 'macros_not_allowed', detail: 'Only plain .xlsx workbooks made from Workspace template are accepted (no macros, no .xls, .xlsb or .xlsm).' };
  }
  if (!lower.endsWith('.xlsx')) return { ok: false, reason: 'not_xlsx', detail: 'The file must be an .xlsx workbook.' };
  if (buf.length > cfg.max_file_bytes) {
    return { ok: false, reason: 'size_or_rows_exceeded', detail: 'The workbook file is larger than the limit in Settings > Data > Imports > Excel security.' };
  }
  const entries = readDirectory(buf, cfg.max_entries);
  if (!entries) return { ok: false, reason: 'not_xlsx', detail: 'The file is not a valid .xlsx workbook.' };
  const partCheck = checkParts(entries, cfg);
  if (partCheck) return partCheck;
  let total = 0;
  const budget = maxUncompressedBytes(limits.max_uncompressed_bytes ?? cfg.max_uncompressed_bytes);
  const ranges: [number, number][] = [];
  for (const e of entries) {
    const dataStart = e.offset + 30 + (e.offset + 30 <= buf.length ? buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28) : 0);
    ranges.push([e.offset, dataStart + e.compressed]);
    total += e.size;
    if (total > budget || (e.size > 1024 * 1024 && e.compressed > 0 && e.size / e.compressed > MAX_RATIO)) {
      return { ok: false, reason: 'size_or_rows_exceeded', detail: 'The workbook expands to an unreasonable size.' };
    }
    if (!localHeaderAgrees(buf, e)) return { ok: false, reason: 'not_xlsx', detail: 'The file is not a valid .xlsx workbook.' };
    // The declared sizes can lie: inflate the entry for real, never past what is left of the budget, and refuse a mismatch.
    const real = realSize(buf, e, budget - (total - e.size));
    if (real === 'too_big') return { ok: false, reason: 'size_or_rows_exceeded', detail: 'The workbook expands to an unreasonable size.' };
    if (real !== e.size) return { ok: false, reason: 'not_xlsx', detail: 'The file is not a valid .xlsx workbook.' };
    if (FORBIDDEN_PARTS.some((re) => re.test(e.name))) {
      return { ok: false, reason: 'macros_not_allowed', detail: 'The workbook contains macros, embedded objects or external links, which are not accepted.' };
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i]![0] < ranges[i - 1]![1]) return { ok: false, reason: 'not_xlsx', detail: 'The file is not a valid .xlsx workbook.' };
  }
  const names = new Set(entries.map((e) => e.name));
  if (!names.has('[Content_Types].xml') || !names.has('xl/workbook.xml')) return { ok: false, reason: 'not_xlsx', detail: 'The file is not a spreadsheet workbook.' };
  if (exceedsXmlBounds(buf, entries)) {
    return { ok: false, reason: 'size_or_rows_exceeded', detail: 'The workbook declares rows, columns or ranges beyond the limits of a spreadsheet.' };
  }
  const xmlCheck = checkXmlParts(buf, entries, cfg);
  if (xmlCheck) return xmlCheck;
  const ct = entries.find((e) => e.name === '[Content_Types].xml');
  const text = ct ? readSmall(buf, ct) : null;
  if (text !== null && /macroEnabled|vbaProject|ms-office\.vbaProject/i.test(text)) {
    return { ok: false, reason: 'macros_not_allowed', detail: 'This is a macro-enabled workbook. Save it as a plain .xlsx.' };
  }
  return { ok: true };
}

/** Excel's own grid limits; a workbook declaring more is crafted, and parsers that expand the declared range exhaust memory on it. */
const MAX_COLUMN = 16384; // XFD
const MAX_ROW = 1048576;
const MAX_SHEET_ID = 1000000;

function columnNumber(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

/**
 * Bounds on the numbers a workbook declares about itself, checked on the raw XML before any parser expands them:
 * column/row declarations, sheet ids, merged-cell and validation ranges, defined names, drawing anchors, and
 * prototype-polluting identifiers. Only xl/ XML parts are scanned, each inflated to its already-verified size.
 */
function exceedsXmlBounds(buf: Buffer, entries: Entry[]): boolean {
  for (const e of entries) {
    if (!e.name.startsWith('xl/') || !e.name.endsWith('.xml')) continue;
    const data = entryBytes(buf, e);
    if (data === null) return true;
    const xml = strFromU8(data);
    if (xml.includes('__proto__')) return true;
    for (const m of xml.matchAll(/<col\b[^>]*\b(?:min|max)\s*=\s*["'](\d+)["']/g)) if (Number(m[1]) > MAX_COLUMN) return true;
    for (const m of xml.matchAll(/<row\b[^>]*\br\s*=\s*["'](\d+)["']/g)) if (Number(m[1]) > MAX_ROW) return true;
    for (const m of xml.matchAll(/\bsheetId\s*=\s*["'](\d+)["']/g)) if (Number(m[1]) > MAX_SHEET_ID) return true;
    for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?(?:col|row)>(\d+)<\//g)) {
      if (Number(m[1]) > MAX_ROW) return true;
    }
    for (const m of xml.matchAll(/\b(?:ref|sqref)\s*=\s*(?:"([^"]+)"|'([^']+)')/g)) {
      for (const cell of (m[1] ?? m[2])!.matchAll(/\$?([A-Za-z]{1,3})\$?(\d+)/g)) {
        if (columnNumber(cell[1]!) > MAX_COLUMN || Number(cell[2]) > MAX_ROW) return true;
      }
    }
    for (const m of xml.matchAll(/<definedName\b[^>]*>([^<]+)</g)) {
      for (const cell of m[1]!.matchAll(/\$([A-Za-z]{1,3})\$(\d+)/g)) {
        if (columnNumber(cell[1]!) > MAX_COLUMN || Number(cell[2]) > MAX_ROW) return true;
      }
    }
  }
  return false;
}


/**
 * Item 5 (Ahmed 2026-12-16): an allowlist of OOXML parts, not a denylist. Anything not named here —
 * macros, ActiveX, embeddings, external links, connections, query tables, pivot caches, custom XML,
 * printer binaries, unknown parts — is refused before any parser sees the package. Duplicate part
 * names (case-insensitive, the way OOXML readers resolve them), path traversal, absolute paths and
 * backslash separators are refused too: two readers must never disagree about which part is which.
 */
const ALLOWED_PARTS: RegExp[] = [
  /^\[Content_Types\]\.xml$/,
  /^_rels\/\.rels$/,
  /^docProps\/(core|app|custom)\.xml$/,
  /^xl\/workbook\.xml$/,
  /^xl\/_rels\/workbook\.xml\.rels$/,
  /^xl\/worksheets\/sheet\d+\.xml$/,
  /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/,
  /^xl\/sharedStrings\.xml$/,
  /^xl\/styles\.xml$/,
  /^xl\/theme\/theme\d+\.xml$/,
  /^xl\/drawings\/drawing\d+\.xml$/,
  /^xl\/drawings\/_rels\/drawing\d+\.xml\.rels$/,
  /^xl\/charts\/chart\d+\.xml$/,
  /^xl\/charts\/_rels\/chart\d+\.xml\.rels$/,
  /^xl\/media\/image\d+\.(png|jpe?g|gif|bmp)$/i,
  /^xl\/tables\/table\d+\.xml$/,
  /^xl\/comments\d+\.xml$/,
  /^xl\/threadedComments\/threadedComment\d+\.xml$/,
  /^xl\/persons\/person\.xml$/,
  /^xl\/calcChain\.xml$/,
  /^xl\/metadata\.xml$/,
  /^xl\/sheetMetadata\.xml$/,
  /^xl\/slicers\/slicer\d+\.xml$/,
  /^xl\/slicerCaches\/slicerCache\d+\.xml$/,
  /^xl\/timelines\/timeline\d+\.xml$/,
  /^xl\/timelineCaches\/timelineCache\d+\.xml$/,
];

const ALLOWED_DIRS = new Set([
  '_rels/', 'docProps/', 'xl/', 'xl/_rels/', 'xl/worksheets/', 'xl/worksheets/_rels/', 'xl/theme/',
  'xl/drawings/', 'xl/drawings/_rels/', 'xl/charts/', 'xl/charts/_rels/', 'xl/media/', 'xl/tables/',
  'xl/threadedComments/', 'xl/persons/', 'xl/slicers/', 'xl/slicerCaches/', 'xl/timelines/', 'xl/timelineCaches/',
]);

/** True when the part name is on the item-5 allowlist (the one list every surface and the engine share). */
export function isAllowedXlsxPart(name: string): boolean {
  return ALLOWED_PARTS.some((re) => re.test(name));
}

function checkParts(entries: Entry[], cfg: ExcelSecuritySettings): GuardResult | null {
  const seen = new Set<string>();
  let sheets = 0;
  for (const e of entries) {
    const name = e.name;
    if (!name || name.includes('\0') || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name)
      || name.split('/').some((seg) => seg === '..' || seg === '.')) {
      return { ok: false, reason: 'not_xlsx', detail: 'The workbook package contains an unsafe part path.' };
    }
    const key = name.toLowerCase();
    if (seen.has(key)) {
      return { ok: false, reason: 'not_xlsx', detail: 'The workbook package contains a duplicate part, which is not accepted.' };
    }
    seen.add(key);
    if (FORBIDDEN_PARTS.some((re) => re.test(name))) {
      return { ok: false, reason: 'macros_not_allowed', detail: 'The workbook contains macros, embedded objects or external links, which are not accepted.' };
    }
    if (name.endsWith('/')) {
      // A directory entry (some writers emit them) carries no part, but it must still be a folder of an
      // allowlisted part: an embeddings/macros folder is refused like the part it would hold.
      if (!ALLOWED_DIRS.has(name)) {
        return { ok: false, reason: 'not_xlsx', detail: `The workbook contains a part that is not allowed in an uploaded spreadsheet (${name.slice(0, 80)}). Save it as a plain .xlsx with values only.` };
      }
      continue;
    }
    if (!isAllowedXlsxPart(name)) {
      return { ok: false, reason: 'not_xlsx', detail: `The workbook contains a part that is not allowed in an uploaded spreadsheet (${name.slice(0, 80)}). Save it as a plain .xlsx with values only.` };
    }
    if (/^xl\/worksheets\/sheet\d+\.xml$/.test(name)) sheets += 1;
  }
  if (sheets > cfg.max_sheets) {
    return { ok: false, reason: 'size_or_rows_exceeded', detail: `The workbook has more than ${cfg.max_sheets} sheets (Settings > Data > Imports > Excel security).` };
  }
  return null;
}

/** Content types an uploaded workbook may declare; macro/OLE/ActiveX/external types are refused by name. */
const FORBIDDEN_CONTENT_TYPE = /macroEnabled|vbaProject|activeX|oleObject|externalLink|connections|queryTable|pivotCache|customXml/i;

/**
 * XXE and external-reference refusal plus the sheet/row/column/cell limits, on the raw XML of every
 * part before a parser expands it: no DOCTYPE or ENTITY declarations, no stylesheet processing
 * instructions, no external relationship targets except ordinary hyperlinks, and the declared
 * dimensions, row/column numbers, cell count and cell text length stay inside the settings limits.
 */
function checkXmlParts(buf: Buffer, entries: Entry[], cfg: ExcelSecuritySettings): GuardResult | null {
  let cellsTotal = 0;
  const partNames = new Set(entries.filter((e) => !e.name.endsWith('/')).map((e) => e.name));
  for (const e of entries) {
    if (!e.name.endsWith('.xml') && !e.name.endsWith('.rels')) continue;
    const data = entryBytes(buf, e);
    if (data === null) return { ok: false, reason: 'not_xlsx', detail: 'The file is not a valid .xlsx workbook.' };
    // XML parts are UTF-8 (what Excel writes). A UTF-16/32 part would hide DOCTYPE/ENTITY and every
    // limit below from a UTF-8 scan while a parser still decodes it, so it is refused outright,
    // as is a declared encoding other than UTF-8 and any NUL byte inside the markup.
    if ((data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0xfe && data[1] === 0xff) || data.includes(0)) {
      return { ok: false, reason: 'not_xlsx', detail: 'The workbook XML is not UTF-8, which is not accepted.' };
    }
    const xml = strFromU8(data);
    const declaredEncoding = /^\uFEFF?<\?xml\b[^>]*\bencoding\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(xml);
    const encoding = (declaredEncoding?.[1] ?? declaredEncoding?.[2] ?? 'utf-8').toLowerCase();
    if (encoding !== 'utf-8' && encoding !== 'utf8' && encoding !== 'us-ascii') {
      return { ok: false, reason: 'not_xlsx', detail: 'The workbook XML is not UTF-8, which is not accepted.' };
    }
    if (/<!DOCTYPE|<!ENTITY/i.test(xml) || /<\?xml-stylesheet/i.test(xml)) {
      return { ok: false, reason: 'not_xlsx', detail: 'The workbook XML declares a document type or entity, which is not accepted.' };
    }
    if (e.name === '[Content_Types].xml') {
      if (FORBIDDEN_CONTENT_TYPE.test(xml)) {
        return { ok: false, reason: 'macros_not_allowed', detail: 'The workbook declares macros, embedded objects or external links, which are not accepted.' };
      }
      // Every declared part must be an allowlisted part that is actually in the package, and every
      // default extension one an uploaded workbook may carry: the content-type table may not smuggle
      // a part past the allowlist under a second name.
      for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?Override\b[^>]*>/g)) {
        const partName = (attrVal(m[0], 'PartName') ?? '').replace(/^\//, '');
        // A declaration for a part the package does not hold carries nothing: a workbook saved by
        // another program after editing an engine template still declares xl/theme/theme1.xml
        // although no theme part is written. Only an allowed part name may be declared absent;
        // a present part is judged by the allowlist itself, so nothing enters under a declaration.
        if (!partName || !isAllowedXlsxPart(partName)) {
          return { ok: false, reason: 'not_xlsx', detail: 'The workbook declares a part that is not allowed in an uploaded spreadsheet.' };
        }
      }
      for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?Default\b[^>]*>/g)) {
        const ext = (attrVal(m[0], 'Extension') ?? '').toLowerCase();
        if (['xml', 'rels', 'png', 'jpg', 'jpeg', 'gif', 'bmp'].includes(ext)) continue;
        // The one inert declaration: writers emit a default .vml extension whether or not a drawing
        // exists. With no .vml part in the package it smuggles nothing, and an actual VML part is
        // still refused by the part allowlist above; every other unknown extension is refused here.
        const inertVml = ext === 'vml' && ![...partNames].some((name) => name.toLowerCase().endsWith('.vml'));
        if (!inertVml) {
          return { ok: false, reason: 'not_xlsx', detail: 'The workbook declares a part that is not allowed in an uploaded spreadsheet.' };
        }
      }
    }
    if (e.name.endsWith('.rels')) {
      const relIds = new Set<string>();
      for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?Relationship\b[^>]*>/g)) {
        const tag = m[0];
        const id = attrVal(tag, 'Id');
        if (id !== undefined) {
          if (relIds.has(id)) {
            return { ok: false, reason: 'not_xlsx', detail: 'The workbook package contains a duplicate relationship, which is not accepted.' };
          }
          relIds.add(id);
        }
        const type = attrVal(tag, 'Type') ?? '';
        const target = attrVal(tag, 'Target') ?? '';
        if (/^external$/i.test(attrVal(tag, 'TargetMode') ?? '')) {
          const isHyperlink = /\/hyperlink$/i.test(type) && /^(https?:|mailto:)/i.test(target);
          if (!isHyperlink) {
            return { ok: false, reason: 'macros_not_allowed', detail: 'The workbook links to something outside itself, which is not accepted.' };
          }
          continue;
        }
        // An internal relationship must resolve, inside the package, to an allowlisted part that
        // exists: a sheet may not be pointed at a part the allowlist refused, nor outside the package.
        const resolved = resolveRelTarget(e.name, target);
        // The one cosmetic exception: a theme relationship whose theme part was never written
        // (another program re-saving an engine template) points at nothing and carries nothing.
        // Every other relationship must still resolve to a present allowlisted part.
        const absentTheme = resolved !== null && /^xl\/theme\/theme\d+\.xml$/.test(resolved) && !partNames.has(resolved);
        if (!absentTheme && (resolved === null || !isAllowedXlsxPart(resolved) || !partNames.has(resolved))) {
          return { ok: false, reason: 'not_xlsx', detail: 'The workbook links to a part that is not allowed in an uploaded spreadsheet.' };
        }
      }
    }
    if (e.name === 'xl/workbook.xml') {
      const declared = [...xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?sheet\b/g)].length;
      if (declared > cfg.max_sheets) {
        return { ok: false, reason: 'size_or_rows_exceeded', detail: `The workbook declares more than ${cfg.max_sheets} sheets (Settings > Data > Imports > Excel security).` };
      }
    }
    if (/^xl\/worksheets\/sheet\d+\.xml$/.test(e.name)) {
      const over = (what: string): GuardResult => ({
        ok: false, reason: 'size_or_rows_exceeded',
        detail: `A sheet ${what} (Settings > Data > Imports > Excel security).`,
      });
      for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?dimension\b[^>]*>/g)) {
        const ref = attrVal(m[0], 'ref') ?? '';
        for (const cell of ref.matchAll(/\$?([A-Za-z]{1,3})\$?(\d+)/g)) {
          if (Number(cell[2]) > cfg.max_rows_per_sheet) return over(`declares a row beyond the limit of ${cfg.max_rows_per_sheet} rows`);
          if (columnNumber(cell[1]!) > cfg.max_columns_per_sheet) return over(`declares a column beyond the limit of ${cfg.max_columns_per_sheet} columns`);
        }
      }
      for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?col\b[^>]*>/g)) {
        for (const key of ['min', 'max']) {
          const v = Number(attrVal(m[0], key));
          if (Number.isFinite(v) && v > cfg.max_columns_per_sheet) return over(`declares a column beyond the limit of ${cfg.max_columns_per_sheet} columns`);
        }
      }
      // Every row and cell element counts, with or without its reference attribute, and attribute
      // quoting or spacing cannot hide a reference from the limits.
      let rows = 0;
      for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?row\b[^>]*>/g)) {
        rows += 1;
        const r = Number(attrVal(m[0], 'r'));
        if (Number.isFinite(r) && r > cfg.max_rows_per_sheet) return over(`declares a row beyond the limit of ${cfg.max_rows_per_sheet} rows`);
      }
      if (rows > cfg.max_rows_per_sheet) return over(`has more than ${cfg.max_rows_per_sheet} rows`);
      for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?c\b[^>]*>/g)) {
        cellsTotal += 1;
        if (cellsTotal > cfg.max_cells_total) {
          return { ok: false, reason: 'size_or_rows_exceeded', detail: `The workbook has more than ${cfg.max_cells_total} cells (Settings > Data > Imports > Excel security).` };
        }
        const ref = /^\$?([A-Za-z]{1,3})\$?\d+$/.exec(attrVal(m[0], 'r') ?? '');
        if (ref && columnNumber(ref[1]!) > cfg.max_columns_per_sheet) return over(`declares a column beyond the limit of ${cfg.max_columns_per_sheet} columns`);
      }
      for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?(?:v|f)\b[^>]*>([^<]*)</g)) {
        if (m[1]!.length > cfg.max_cell_chars) return over(`holds a cell with more than ${cfg.max_cell_chars} characters`);
      }
      for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?is\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?is>/g)) {
        const text = [...m[1]!.matchAll(/<(?:[A-Za-z_][\w.-]*:)?t\b[^>]*>([^<]*)</g)].reduce((n, t) => n + t[1]!.length, 0);
        if (text > cfg.max_cell_chars) return over(`holds a cell with more than ${cfg.max_cell_chars} characters`);
      }
    }
    if (e.name === 'xl/sharedStrings.xml') {
      let strings = 0;
      for (const m of xml.matchAll(/<(?:[A-Za-z_][\w.-]*:)?si\b[^>]*\/>|<(?:[A-Za-z_][\w.-]*:)?si\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?si>/g)) {
        strings += 1;
        if (strings > cfg.max_cells_total) {
          return { ok: false, reason: 'size_or_rows_exceeded', detail: `The workbook has more than ${cfg.max_cells_total} cells (Settings > Data > Imports > Excel security).` };
        }
        const text = [...(m[1] ?? '').matchAll(/<(?:[A-Za-z_][\w.-]*:)?t\b[^>]*>([^<]*)</g)].reduce((n, t) => n + t[1]!.length, 0);
        if (text > cfg.max_cell_chars) {
          return { ok: false, reason: 'size_or_rows_exceeded', detail: `A cell holds more than ${cfg.max_cell_chars} characters (Settings > Data > Imports > Excel security).` };
        }
      }
    }
  }
  return null;
}

/** Resolves a relationship target against its .rels part; null when it escapes the package. */
function resolveRelTarget(relsName: string, target: string): string | null {
  if (!target || target.includes('\\') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target)) return null;
  const decoded = (() => { try { return decodeURIComponent(target); } catch { return target; } })();
  const base = decoded.startsWith('/')
    ? []
    : relsName.replace(/(^|\/)_rels\/[^/]*\.rels$/, '$1').split('/').filter(Boolean);
  const out: string[] = [...base];
  for (const seg of decoded.replace(/^\//, '').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (!out.length) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join('/');
}

/**
 * Why a workbook that passed the guard could not be parsed, in words the user can act on (owner report 2026-11-09).
 * `logged` is a short technical cause for the System Log (first line of the parser error, no cell values).
 */
export function explainUnreadable(buf: Buffer, err: unknown): { detail: string; logged: string } {
  const msg = err instanceof Error ? (err.message.split('\n')[0] ?? '') : String(err);
  const logged = msg.slice(0, 200);
  const entries = readDirectory(buf);
  const wb = entries?.find((e) => e.name === 'xl/workbook.xml');
  const wbXml = wb ? readSmall(buf, wb) : null;
  if (wbXml !== null && /purl\.oclc\.org\/ooxml\/spreadsheetml/i.test(wbXml)) {
    return { logged: logged || 'strict_ooxml', detail: 'The file was saved as "Strict Open XML Spreadsheet". In your spreadsheet program choose File › Save As › spreadsheet workbook (*.xlsx) and upload it again.' };
  }
  if (/shared formula/i.test(msg)) {
    return { logged, detail: 'The file has formulas copied across cells. Paste the data as values only (Paste Special › Values), save as a spreadsheet workbook (*.xlsx) and upload it again.' };
  }
  return { logged, detail: 'The file could not be read as a spreadsheet workbook. Open it in a spreadsheet program, paste the data as values only (no formulas), save it as a spreadsheet workbook (*.xlsx) and upload it again.' };
}

const SSML_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

/**
 * Some programs other than desktop Excel (for example exports written with the OpenXML SDK) bind the SpreadsheetML namespace to a prefix
 * (`<x:workbook xmlns:x="…">`). The XML is valid, but the readers here match the plain element names, so such a file reads as having no
 * sheets ("Cannot read properties of undefined (reading 'sheets')", owner report 2026-11-09). This rewrites only the XML parts of `xl/`
 * whose SpreadsheetML elements carry a prefix, to the plain form Excel itself writes, and returns the repacked package; null when nothing
 * needed it. Call it only on a buffer that passed guardXlsx, and run guardXlsx again on the result before any parser sees it.
 */
export function normalizeSpreadsheetPrefixes(buf: Buffer): Buffer | null {
  const entries = readDirectory(buf);
  const wb = entries?.find((e) => e.name === 'xl/workbook.xml');
  const wbXml = wb ? readSmall(buf, wb) : null;
  if (wbXml === null || !prefixFor(wbXml)) return null;
  // Rebuild the package from the entries guardXlsx already checked (this module's own directory reader), never from a second ZIP parser:
  // each entry is inflated to exactly its verified size, and a duplicate name or an unreadable entry stops the rewrite.
  if (!entries) return null;
  const files: Record<string, Uint8Array> = {};
  let changed = false;
  for (const e of entries) {
    if (Object.prototype.hasOwnProperty.call(files, e.name)) return null;
    const data = entryBytes(buf, e);
    if (data === null) return null;
    files[e.name] = data;
    if (!e.name.startsWith('xl/') || !e.name.endsWith('.xml')) continue;
    const text = strFromU8(data);
    const p = prefixFor(text);
    if (!p) continue;
    files[e.name] = strToU8(unprefix(text, p));
    changed = true;
  }
  return changed ? Buffer.from(zipSync(files, { level: 6 })) : null;
}

/** The bytes of one checked entry, inflated to exactly its declared size (the size guardXlsx verified); null otherwise. */
function entryBytes(buf: Buffer, e: Entry): Uint8Array | null {
  if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50) return null;
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  if (start + e.compressed > buf.length) return null;
  const raw = buf.subarray(start, start + e.compressed);
  try {
    const out = e.method === 0 ? raw : e.method === 8 ? inflateRawSync(raw, { maxOutputLength: Math.max(1, e.size) }) : null;
    return out !== null && out.length === e.size ? new Uint8Array(out) : null;
  } catch {
    return null;
  }
}

/** The prefix bound to the SpreadsheetML main namespace on the root element, when that root has no default namespace of its own. */
function prefixFor(xml: string): string | null {
  const root = /<([A-Za-z_][\w.-]*):[A-Za-z_][\w.-]*\b[^>]*>/.exec(xml.replace(/^\uFEFF?(<\?xml[^>]*\?>\s*)?/, ''));
  if (!root) return null;
  const p = root[1]!;
  const tag = root[0];
  if (!tag.includes(`xmlns:${p}="${SSML_MAIN}"`) || /\sxmlns="/.test(tag)) return null;
  return p;
}

function unprefix(xml: string, p: string): string {
  const esc = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return xml
    .replace(new RegExp(`<(/?)${esc}:`, 'g'), '<$1')
    .replace(`xmlns:${p}="${SSML_MAIN}"`, `xmlns="${SSML_MAIN}"`);
}
