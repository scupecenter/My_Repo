import { ProblemException } from '../common/problem';
import { pdfEngineConfigFromSettings, type PdfEngineConfig, type PdfEngineSettings } from '../pdf/pdf.service';
import type { Tx } from './tx';

const PDF_UNAVAILABLE_DETAIL = 'The PDF engine (Chromium on the server) was not found. A System Admin can enter its path, test it and activate it in Settings > PMO export.';

/**
 * The one central reader of the PDF engine activation (DIRECT-ACT-48): pdf_engine_cfg() returns the
 * effective pmo_exports engine fields with no session, so the weekly pack, the PMO export and the
 * public health check all read the same screen values. No server environment, no parallel engine.
 * A missing answer fails closed instead of falling back to an enabled engine. It lives in db/ so
 * the raw door call stays inside the database layer (architecture gate raw-SQL ratchet).
 */
export const loadPdfEngineConfig = async (db: { tx: Pick<Tx, '$queryRaw'> }): Promise<PdfEngineConfig> => {
  const r = await db.tx.$queryRaw<{ j: PdfEngineSettings }[]>`SELECT pdf_engine_cfg() AS j`;
  if (!r[0]?.j) throw new ProblemException(503, 'internal_error', { detail: PDF_UNAVAILABLE_DETAIL });
  return pdfEngineConfigFromSettings(r[0].j);
};
