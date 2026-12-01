import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/** What a stamp or a certificate line says about one sign-off. Only text that the database took from the session. */
export interface StampInfo {
  level: number;
  name: string;
  employeeId: string | null;
  at: Date;
  sourceSha256: string;
}

export interface StampOptions { corner: 'bottom_right' | 'bottom_left'; page: 'first' | 'last' }

/** The standard PDF fonts hold Latin text only. A name in another script is left out of the drawn text (the record keeps it); the employee id always shows. */
export const latinOnly = (s: string): string => (/^[\x20-\x7E\xA0-\xFF]*$/.test(s) ? s : '');

const stampTime = (d: Date): string => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** True when the bytes are a PDF (the header is within the first kilobyte). */
export const isPdf = (b: Buffer): boolean => b.subarray(0, 1024).includes('%PDF-');

/**
 * Draws a sign-off stamp on one page of a COPY of a PDF and returns the new bytes. The original buffer is never changed. Level 2 sits above level 1, so both show.
 * Throws when pdf-lib cannot read the file (encrypted, damaged); the caller then issues a certificate instead.
 */
export async function stampPdf(source: Buffer, info: StampInfo, opt: StampOptions): Promise<Buffer> {
  const doc = await PDFDocument.load(source, { ignoreEncryption: false, updateMetadata: false });
  const pages = doc.getPages();
  if (pages.length === 0) throw new Error('empty pdf');
  const page = opt.page === 'first' ? pages[0]! : pages[pages.length - 1]!;
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const w = 214, h = 62, m = 24, gap = 6;
  const { width } = page.getSize();
  const x = opt.corner === 'bottom_right' ? Math.max(m, width - w - m) : m;
  const y = m + (info.level - 1) * (h + gap);
  const blue = rgb(0.1, 0.25, 0.55);
  page.drawRectangle({ x, y, width: w, height: h, borderColor: blue, borderWidth: 1, color: rgb(1, 1, 1), opacity: 0.92 });
  page.drawText(`Signed electronically - level ${info.level}`, { x: x + 8, y: y + h - 15, size: 8.5, font: bold, color: blue });
  const who = [latinOnly(info.name), info.employeeId ? `ID ${info.employeeId}` : ''].filter(Boolean).join('  ');
  page.drawText(who || 'Signer recorded in the system', { x: x + 8, y: y + h - 29, size: 9, font, color: rgb(0, 0, 0), maxWidth: w - 16 });
  page.drawText(stampTime(info.at), { x: x + 8, y: y + h - 42, size: 8, font, color: rgb(0.2, 0.2, 0.2) });
  page.drawText(`Original SHA-256 ${info.sourceSha256.slice(0, 16)}`, { x: x + 8, y: y + 8, size: 6.5, font, color: rgb(0.35, 0.35, 0.35) });
  return Buffer.from(await doc.save());
}

export interface CertificateInput {
  title: string;
  kind: string;
  sourceSha256: string;
  sign: StampInfo[];
  generatedAt: Date;
}

/** One-page PDF certificate for a document that is not a PDF. It names the document by its hash and lists the sign-offs. */
export async function certificatePdf(c: CertificateInput): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const blue = rgb(0.1, 0.25, 0.55);
  let y = 780;
  const line = (t: string, o: { b?: boolean; size?: number; color?: ReturnType<typeof rgb> } = {}) => {
    page.drawText(t, { x: 56, y, size: o.size ?? 10.5, font: o.b ? bold : font, color: o.color ?? rgb(0, 0, 0), maxWidth: 483 });
    y -= (o.size ?? 10.5) + 9;
  };
  line('Electronic sign-off certificate', { b: true, size: 18, color: blue });
  y -= 8;
  line(`Document: ${latinOnly(c.title) || '(name recorded in the system)'}`);
  line(`Kind: ${c.kind}`);
  line(`SHA-256 of the document: ${c.sourceSha256.slice(0, 32)}`, { size: 9 });
  line(`                                           ${c.sourceSha256.slice(32)}`, { size: 9 });
  y -= 10;
  line('Sign-offs', { b: true, size: 12, color: blue });
  for (const s of c.sign) {
    const who = [latinOnly(s.name), s.employeeId ? `ID ${s.employeeId}` : ''].filter(Boolean).join('  ') || 'Signer recorded in the system';
    line(`Level ${s.level}: ${who}`);
    line(`    ${stampTime(s.at)}`, { size: 9, color: rgb(0.25, 0.25, 0.25) });
  }
  y -= 14;
  line('The original file is unchanged. This sheet is a separate copy that records who signed it and when.', { size: 9, color: rgb(0.3, 0.3, 0.3) });
  line(`Issued ${stampTime(c.generatedAt)}`, { size: 9, color: rgb(0.3, 0.3, 0.3) });
  return Buffer.from(await doc.save());
}
