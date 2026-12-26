import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * Item 46 Audit Pack (migration 999753) inside carrier #4462 Report Center.
 * The pack is built ONLY from system data read by the database door
 * om_audit_pack_source (om_kpi_json + om_tco_summary under the caller's
 * region scope): the request schema has no rows field and is strict, so
 * caller-sent rows are refused. Files: summary.pdf + data.xlsx + data.csv
 * + manifest.json with SHA-256 per file and for the pack, audience
 * redaction by default for customer/regulator (prices/costs/contacts/
 * internal hidden), optional X.509 signing through the KMS/HSM door only
 * (absent = unsigned, never fake). Settings compliance.audit_pack OFF by
 * default; DB doors re-check redaction and recompute hashes;
 * can_execute=false. PDF/XLSX are generated here with no external library.
 */
export const OM_AUDIT_CAN_EXECUTE = false as const;

export const omAuditPackSchema = z.object({
  region_id: z.number().int().positive(),
  project_id: z.guid().nullable().optional(),
  external_party_id: z.guid().nullable().optional(),
  audience: z.enum(["internal", "customer", "regulator"]),
  period_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  period_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  // Optional real signature from the KMS/HSM door; the database refuses
  // it while signing is off and requires it when signing is required.
  signature: z.string().min(8).max(8192).optional(),
  signing_key_ref: z.string().min(1).max(300).optional(),
}).strict().refine(
  (v) => !v.period_from || !v.period_to || v.period_to >= v.period_from,
  { message: "period_to must not be before period_from" },
);

export const omTcoSchema = z.object({
  from: z.string().min(4).max(40).optional(),
  to: z.string().min(4).max(40).optional(),
  region_id: z.coerce.number().int().positive().optional(),
}).strict().refine(
  (v) => !v.from || !v.to || Date.parse(v.to) > Date.parse(v.from),
  { message: "to must be after from" },
);

const HIDDEN = [
  "price", "amount", "contact", "contacts", "internal_note", "internal",
  "secret", "token", "cost", "fuel_cost", "energy_cost", "lease_cost",
  "tco_total", "monthly_amount", "period_amount",
];

export function redactRow(
  row: Record<string, unknown>, audience: string,
): Record<string, unknown> {
  if (audience === "internal") return { ...row };
  return Object.fromEntries(
    Object.entries(row).filter(([k]) => !HIDDEN.includes(k.toLowerCase())),
  );
}

const sha = (b: string | Buffer): string => createHash("sha256").update(b).digest("hex");

function columnsOf(rows: Record<string, unknown>[]): string[] {
  return [...new Set(rows.flatMap((r) => Object.keys(r)))];
}

function csv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = columnsOf(rows);
  const esc = (v: unknown): string => `"${String(v ?? "").replaceAll('"', '""')}"`;
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n") + "\n";
}

function crc32(buf: Buffer): number {
  let table = (crc32 as { t?: number[] }).t;
  if (!table) {
    table = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    (crc32 as { t?: number[] }).t = table;
  }
  let c = 0xffffffff;
  for (const b of buf) c = table[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipStore(files: { name: string; data: string | Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name);
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data);
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(name.length, 26);
    locals.push(h, name, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
    central.push(c, name);
    off += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

const xmlEsc = (v: unknown): string => String(v ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;");

/** Real .xlsx (Office Open XML) with inline strings/numbers, no library. */
export function xlsxStore(rows: Record<string, unknown>[]): Buffer {
  const cols = columnsOf(rows);
  const cell = (v: unknown): string => (typeof v === "number" && Number.isFinite(v)
    ? `<c><v>${v}</v></c>`
    : `<c t="inlineStr"><is><t>${xmlEsc(v)}</t></is></c>`);
  const sheetRows = [
    `<row>${cols.map((c) => cell(c)).join("")}</row>`,
    ...rows.map((r) => `<row>${cols.map((c) => cell(r[c])).join("")}</row>`),
  ].join("");
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<sheetData>${sheetRows}</sheetData></worksheet>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" `
    + `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
    + `<sheets><sheet name="Audit Pack" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
    + `<Default Extension="xml" ContentType="application/xml"/>`
    + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
    + `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`;
  return zipStore([
    { name: "[Content_Types].xml", data: types },
    { name: "_rels/.rels", data: rootRels },
    { name: "xl/workbook.xml", data: workbook },
    { name: "xl/_rels/workbook.xml.rels", data: rels },
    { name: "xl/worksheets/sheet1.xml", data: sheet },
  ]);
}

/** Minimal valid multi-page PDF (Helvetica text), no library. */
export function pdfText(lines: string[]): Buffer {
  const clean = lines.map((l) => l.replace(/[^\x20-\x7E]/g, "?").slice(0, 110));
  const perPage = 45;
  const pages: string[][] = [];
  for (let i = 0; i < clean.length; i += perPage) pages.push(clean.slice(i, i + perPage));
  if (!pages.length) pages.push(["Audit Pack"]);
  const objects: string[] = [];
  const pageIds: number[] = [];
  // 1 catalog, 2 pages, 3 font, then page/content pairs.
  pages.forEach((pageLines, i) => {
    const pageId = 4 + i * 2;
    pageIds.push(pageId);
    const text = pageLines
      .map((l) => `(${l.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)")}) Tj T*`)
      .join("\n");
    const stream = `BT /F1 10 Tf 40 800 Td 14 TL\n${text}\nET`;
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] `
      + `/Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
    objects[pageId + 1] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
  });
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  let out = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = Buffer.byteLength(out);
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) {
    out += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export interface AuditPackBuilt {
  manifest: Record<string, unknown>;
  csvText: string;
  summaryText: string;
  pdf: Buffer;
  xlsx: Buffer;
  zip: Buffer;
}

export function buildAuditPack(input: {
  audience: string;
  projectId: string | null;
  /** System rows from om_audit_pack_source only; never caller-sent. */
  rows: Record<string, unknown>[];
  datasets?: string[];
  missing?: string[];
  periodFrom?: string | null;
  periodTo?: string | null;
  generatedAt: string;
  sourceSha256?: string | null;
  regionId?: number | null;
  sign?: (packSha256: string) => string;
}): AuditPackBuilt {
  const safe = input.rows.map((r) => redactRow(r, input.audience));
  const csvText = csv(safe);
  const summaryText =
    `Audit Pack\nProject: ${input.projectId ?? ""}\nAudience: ${input.audience}\n` +
    `Generated: ${input.generatedAt}\nPeriod: ${input.periodFrom ?? ""} to ${input.periodTo ?? ""}\n` +
    `Datasets: ${(input.datasets ?? []).join(", ")}\nRows: ${safe.length}\n` +
    `Missing: ${(input.missing ?? []).join("; ")}\nSource: system data (om_audit_pack_source)\n`;
  const cols = columnsOf(safe);
  const pdfLines = [
    ...summaryText.trimEnd().split("\n"),
    "",
    cols.join(" | "),
    ...safe.map((r) => cols.map((c) => String(r[c] ?? "")).join(" | ")),
  ];
  const pdf = pdfText(pdfLines);
  const xlsx = xlsxStore(safe);
  const files = [
    { name: "summary.pdf", data: pdf },
    { name: "data.xlsx", data: xlsx },
    { name: "data.csv", data: csvText },
  ];
  const manifest: Record<string, unknown> = {
    project_id: input.projectId,
    audience: input.audience,
    generated_at: input.generatedAt,
    source: "system_data",
    source_sha256: input.sourceSha256 ?? null,
    region_id: input.regionId ?? null,
    datasets: input.datasets ?? [],
    files: files.map((f) => ({
      name: f.name, sha256: sha(f.data), bytes: Buffer.byteLength(f.data as Buffer),
    })),
  };
  manifest.pack_sha256 = sha(
    (manifest.files as { sha256: string }[]).map((f) => f.sha256).join(":"),
  );
  if (input.sign) manifest.signature = input.sign(manifest.pack_sha256 as string);
  const manifestText = JSON.stringify(manifest, null, 2);
  return {
    manifest, csvText, summaryText, pdf, xlsx,
    zip: zipStore([...files, { name: "manifest.json", data: manifestText }]),
  };
}
