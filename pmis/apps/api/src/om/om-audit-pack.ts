import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * Item 46 Audit Pack (migration 999753) inside carrier #4462 Report Center:
 * ZIP of summary + CSV + manifest.json with SHA-256 per file and for the
 * pack, audience redaction by default for customer/regulator, optional
 * X.509 signing through the KMS/HSM door only (absent = unsigned, never
 * fake). Settings compliance.audit_pack OFF by default; DB door re-checks
 * redaction and recomputes hashes; can_execute=false.
 */
export const OM_AUDIT_CAN_EXECUTE = false as const;

export const omAuditPackSchema = z.object({
  region_id: z.number().int().positive(),
  project_id: z.guid().nullable().optional(),
  external_party_id: z.guid().nullable().optional(),
  audience: z.enum(["internal", "customer", "regulator"]),
  period_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  period_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  rows: z.array(z.record(z.string(), z.unknown())).max(5000),
}).strict();

export const omTcoSchema = z.object({
  from: z.string().nullable().optional(),
}).strict();

const HIDDEN = ["price", "amount", "contact", "contacts", "internal_note", "internal", "secret", "token"];

export function redactRow(
  row: Record<string, unknown>, audience: string,
): Record<string, unknown> {
  if (audience === "internal") return { ...row };
  return Object.fromEntries(
    Object.entries(row).filter(([k]) => !HIDDEN.includes(k.toLowerCase())),
  );
}

const sha = (b: string | Buffer): string => createHash("sha256").update(b).digest("hex");

function csv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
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

export interface AuditPackBuilt {
  manifest: Record<string, unknown>;
  csvText: string;
  summaryText: string;
  zip: Buffer;
}

export function buildAuditPack(input: {
  audience: string;
  projectId: string | null;
  rows: Record<string, unknown>[];
  generatedAt: string;
  sign?: (packSha256: string) => string;
}): AuditPackBuilt {
  const safe = input.rows.map((r) => redactRow(r, input.audience));
  const csvText = csv(safe);
  const summaryText =
    `Audit Pack\nProject: ${input.projectId ?? ""}\nAudience: ${input.audience}\n` +
    `Generated: ${input.generatedAt}\nRows: ${safe.length}\n`;
  const files = [
    { name: "summary.txt", data: summaryText },
    { name: "data.csv", data: csvText },
  ];
  const manifest: Record<string, unknown> = {
    project_id: input.projectId,
    audience: input.audience,
    generated_at: input.generatedAt,
    files: files.map((f) => ({
      name: f.name, sha256: sha(f.data), bytes: Buffer.byteLength(f.data),
    })),
  };
  manifest.pack_sha256 = sha(
    (manifest.files as { sha256: string }[]).map((f) => f.sha256).join(":"),
  );
  if (input.sign) manifest.signature = input.sign(manifest.pack_sha256 as string);
  const manifestText = JSON.stringify(manifest, null, 2);
  (manifest.files as unknown[]).push({
    name: "manifest.json", sha256: sha(manifestText), bytes: Buffer.byteLength(manifestText),
  });
  return {
    manifest, csvText, summaryText,
    zip: zipStore([...files, { name: "manifest.json", data: manifestText }]),
  };
}
