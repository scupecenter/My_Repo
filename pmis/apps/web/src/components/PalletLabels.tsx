import * as Dialog from '@radix-ui/react-dialog';
import { Printer, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePrintWhLabels, useWhPalletLabels, type WhPallet } from '@/api/whSscc';
import { errText } from '@/components/FormDialog';
import { QrCode } from '@/components/TwoFactor';
import { QueryFallback } from '@/components/States';

const SIZE: Record<string, string> = { a6: 'w-[105mm] min-h-[148mm]', a5: 'w-[148mm] min-h-[210mm]', a4: 'w-[210mm] min-h-[297mm]', l100x150: 'w-[100mm] min-h-[150mm]' };
/** The address a pallet label carries. The SSCC is the whole key: the scan page and the receive screen read it. */
export const palletLink = (sscc: string, origin = window.location.origin) => `${origin}/warehouse/pallet/${encodeURIComponent(sscc)}`;

/** One pallet label (a logistics label): the pallet number, the human-readable SSCC in groups, the QR, the receipt and shipment numbers, and what is on it. */
export function PalletLabel({ p, size, contents }: { p: WhPallet; size: string; contents: boolean }) {
  const { t } = useTranslation();
  return (
    <div data-pallet-label="" data-testid={`pallet-label-${p.id}`} className={`${SIZE[size] ?? SIZE.a6} space-y-2 break-inside-avoid border border-black bg-white p-4 text-black`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs uppercase">{t('whs3.pallet')}</div>
          <div className="mono text-3xl font-bold" dir="ltr">{p.pallet_no}</div>
          {p.pallet_type && <div className="text-sm">{p.pallet_type}</div>}
        </div>
        {p.sscc && <span className="shrink-0 [&_svg]:block" style={{ width: 120, height: 120 }}><QrCode value={palletLink(p.sscc)} label={t('whs3.qr_label', { code: p.pallet_no })} /></span>}
      </div>
      <div className="border-y border-black py-2">
        <div className="text-xs">SSCC</div>
        <div className="mono text-2xl font-bold" dir="ltr" data-testid={`pallet-sscc-${p.id}`}>{p.sscc_human ?? t('whs3.no_code')}</div>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        {p.doc_no && <><dt>{t('whs3.receipt')}</dt><dd className="mono" dir="ltr">{p.doc_no}</dd></>}
        {p.shipment_no && <><dt>{t('whs3.shipment')}</dt><dd className="mono" dir="ltr">{p.shipment_no}</dd></>}
        {p.bol_awb_no && <><dt>BOL / AWB</dt><dd className="mono" dir="ltr">{p.bol_awb_no}</dd></>}
        <dt>{t('whs3.cartons')}</dt><dd>{(p.cartons ?? []).length}</dd>
      </dl>
      {contents && (p.items ?? []).length > 0 && (
        <table className="w-full text-start text-sm"><tbody>
          {p.items!.map((i) => (
            <tr key={i.item_code} className="border-t border-black/30"><td className="mono py-0.5 pe-2" dir="ltr">{i.item_code}</td><td className="py-0.5"><bdi>{i.name_en}</bdi>{i.name_ar && <> / <bdi dir="rtl" lang="ar">{i.name_ar}</bdi></>}</td><td className="py-0.5 text-end">{i.qty}</td></tr>
          ))}
        </tbody></table>
      )}
    </div>
  );
}

/** Print the pallet labels of one receipt. "Print" gives every pallet its code (generated from the Settings prefix) and counts one print; the labels on screen are what prints. */
export function PalletLabelsDialog({ movementId, open, onClose }: { movementId: string; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const q = useWhPalletLabels(open ? movementId : null);
  const print = usePrintWhLabels();
  const d = q.data;
  const missing = (d?.items ?? []).some((p) => !p.sscc);
  const doPrint = () => { if (missing) print.mutate(movementId, { onSuccess: () => setTimeout(() => window.print(), 50) }); else window.print(); };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay data-qr-overlay="" className="fixed inset-0 z-[80] bg-scrim/60" />
        <Dialog.Content data-testid="pallet-labels-dialog" aria-describedby={undefined} className="card fixed inset-x-0 top-[4vh] z-[80] mx-auto flex max-h-[90vh] w-[min(900px,96vw)] flex-col gap-3 p-5">
          <div className="flex items-start gap-2">
            <Dialog.Title className="flex-1 text-lg font-bold">{t('whs3.labels_title', { doc: d?.doc_no ?? '' })}</Dialog.Title>
            <Dialog.Close asChild><button type="button" className="btn px-2" aria-label={t('whs3.close')} data-testid="pallet-labels-close"><X size={16} /></button></Dialog.Close>
          </div>
          <p className="text-sm text-mute">{t('whs3.labels_note')}</p>
          {!d ? <QueryFallback queries={[q]} testid="pallet-labels-loading" /> : d.items.length === 0 ? <p className="text-sm" data-testid="pallet-labels-none">{t('whs3.no_pallets')}</p> : (
            <div className="min-h-0 flex-1 space-y-3 overflow-auto rounded-md border border-line bg-white p-3" data-asset-labels="" data-testid="pallet-labels-sheet">
              {d.items.map((p) => <PalletLabel key={p.id} p={p} size={d.size} contents={d.show_contents} />)}
            </div>
          )}
          {print.isError && <p role="alert" className="text-sm text-lateInk" data-testid="pallet-labels-error">{errText(print.error, t)}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-accent" data-testid="pallet-labels-print" disabled={!d || d.items.length === 0 || print.isPending} onClick={doPrint}><Printer size={16} />{t('whs3.print')}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
