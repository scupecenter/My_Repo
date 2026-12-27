/**
 * Connect Mobile surface for packages 30/58 (OCR/ClamAV, VirusTotal/ICAP).
 * Read-only status: scan verdicts and delivery/DLQ state from the same API
 * doors the web Settings screen uses; enabling, sealed keys and Test stay
 * admin-only on the web. An unscanned file is never shown clean.
 */
export interface ScanConnectorCard {
  key: 'documents.scan_connectors' | 'documents.virustotal_icap';
  nameEn: string;
  nameAr: string;
  deliveriesPath: string;
}
export const SCAN_CONNECTOR_CARDS: ScanConnectorCard[] = [
  {
    key: 'documents.scan_connectors', nameEn: 'OCR / ClamAV', nameAr: 'OCR وClamAV',
    deliveriesPath: '/documents/scan-connectors/deliveries',
  },
  {
    key: 'documents.virustotal_icap', nameEn: 'VirusTotal / ICAP', nameAr: 'VirusTotal وICAP',
    deliveriesPath: '/documents/scan-connectors/deliveries',
  },
];
export type ScanStatus = 'clean' | 'pending_rescan' | 'infected';
export function scanStatusLabel(status: string, lang: 'ar' | 'en'): string {
  const labels: Record<ScanStatus, { ar: string; en: string }> = {
    clean: { ar: 'نظيف', en: 'Clean' },
    pending_rescan: { ar: 'بانتظار إعادة الفحص', en: 'Pending rescan' },
    infected: { ar: 'مصاب', en: 'Infected' },
  };
  return labels[status as ScanStatus]?.[lang] ?? labels.pending_rescan[lang];
}
export interface ScanDeliverySummary { pending: number; delivered: number; dead: number }
export function summarizeScanDeliveries(
  rows: readonly { status?: string }[],
): ScanDeliverySummary {
  const out: ScanDeliverySummary = { pending: 0, delivered: 0, dead: 0 };
  for (const r of rows) {
    if (r.status === 'pending') out.pending += 1;
    else if (r.status === 'delivered') out.delivered += 1;
    else if (r.status === 'dead') out.dead += 1;
  }
  return out;
}
