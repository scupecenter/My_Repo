import * as Dialog from '@radix-ui/react-dialog';
import { Printer, QrCode as QrIcon, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QrCode } from '@/components/TwoFactor';
import { Tip } from '@/components/Tip';

export interface QrLabel { url: string; code: string; lines: string[] }

/** The address a scan opens, from a path of this app. */
export const appLink = (path: string, origin = window.location.origin) => `${origin}${path}`;

/** One printable label: the code, the lines under it and the address. The same look as the site label (SiteQr). */
export function QrLabelSheet({ label, testid }: { label: QrLabel; testid: string }) {
  const { t } = useTranslation();
  return (
    <div data-qr-sheet="" data-testid={testid} className="flex flex-wrap items-center justify-center gap-6 rounded-md border border-line bg-white p-5 text-black">
      <QrCode value={label.url} label={t('qrl.qr_label', { code: label.code })} />
      <div className="min-w-0 max-w-[22rem] space-y-1">
        <div className="mono text-3xl font-bold" dir="ltr">{label.code}</div>
        {label.lines.filter(Boolean).map((l, i) => <div key={i} className="text-lg font-semibold"><bdi>{l}</bdi></div>)}
        <div className="break-all pt-2 text-xs" dir="ltr">{label.url}</div>
      </div>
    </div>
  );
}

/**
 * QR label button (WH-4): one icon button that opens a printable sheet with one or many labels. Nothing is stored or sent: the code is drawn in the browser and the
 * address is the ordinary page, so scanning gives exactly the rights the person already has (no new door). Shown only where Settings > Screens > Records turns it on.
 */
export function RecordQrButton({ labels, testid, title }: { labels: QrLabel[]; testid: string; title: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Tip text={t('qrl.button_hint')}>
        <Dialog.Trigger asChild>
          <button type="button" className="btn px-2" data-testid={`${testid}-open`} aria-label={t('qrl.button_hint')}><QrIcon size={16} /></button>
        </Dialog.Trigger>
      </Tip>
      <Dialog.Portal>
        <Dialog.Overlay data-qr-overlay="" className="fixed inset-0 z-[80] bg-scrim/60" />
        <Dialog.Content data-qr-dialog="" data-testid={`${testid}-dialog`} aria-describedby={undefined} className="card fixed inset-x-0 top-[6vh] z-[80] mx-auto max-h-[88vh] w-[min(680px,94vw)] space-y-3 overflow-auto p-5">
          <div className="flex items-start gap-2">
            <Dialog.Title className="flex-1 text-lg font-bold">{title}</Dialog.Title>
            <Tip text={t('siteqr.close')}><Dialog.Close asChild><button type="button" className="btn px-2" aria-label={t('siteqr.close')}><X size={16} /></button></Dialog.Close></Tip>
          </div>
          <p className="text-sm text-mute">{t('qrl.note')}</p>
          <div className="space-y-3" data-qr-sheets="">{labels.map((l) => <QrLabelSheet key={l.url} label={l} testid={`${testid}-sheet`} />)}</div>
          <div className="flex justify-end">
            <Tip text={t('siteqr.print_hint')}><button type="button" className="btn btn-accent" data-testid={`${testid}-print`} onClick={() => window.print()}><Printer size={16} />{t('siteqr.print')}</button></Tip>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
