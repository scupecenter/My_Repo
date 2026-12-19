import { Prisma } from '../generated/prisma/client';
import { ProblemException } from '../common/problem';
import { pdfEngineConfigFromSettings, type PdfEngineConfig, type PdfEngineSettings } from '../pdf/pdf.service';
import { readSessionlessDoorJson, type RawDoorDb } from './db-call.service';

const PDF_UNAVAILABLE_DETAIL = 'The PDF engine (Chromium on the server) was not found. A System Admin can enter its path, test it and activate it in Settings > PMO export.';

/**
 * The one central reader of the PDF engine activation (DIRECT-ACT-48): pdf_engine_cfg() returns the
 * effective pmo_exports engine fields with no session, so the weekly pack, the PMO export and the
 * public health check all read the same screen values. No server environment, no parallel engine.
 * A missing answer fails closed instead of falling back to an enabled engine. The raw door call
 * itself stays in db-call.service.ts (the one SQL door), so this file adds no new raw-query file
 * to the C4 ratchet.
 */
export const loadPdfEngineConfig = async (db: RawDoorDb): Promise<PdfEngineConfig> => {
  const j = await readSessionlessDoorJson<PdfEngineSettings>(db, Prisma.sql`SELECT pdf_engine_cfg() AS j`);
  if (!j) throw new ProblemException(503, 'internal_error', { detail: PDF_UNAVAILABLE_DETAIL });
  return pdfEngineConfigFromSettings(j);
};
