import * as Dialog from '@radix-ui/react-dialog';
import { Copy, Check, Printer, QrCode as QrIcon, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QrCode } from '@/components/TwoFactor';
import { Tip } from '@/components/Tip';

export interface QrLabelStrings { title: string; note: string; qrLabel: string; scan: string; hint: string }
const ZOOM = { small: 0.7, medium: 1, large: 1.35 } as const;

/**
 * One printable QR label: an icon button that opens a sheet with the code, a short code, the names and the address in words, ready to print.
 * Shared by the site label (SiteQrButton) and the labels of tools and equipment records and warehouse items (ENG-5). Nothing is stored or sent: the code is
 * drawn in the browser and the address is the ordinary page of the record, so a scan gives exactly the rights the person already has (no new door).
 */
export function QrLabelButton({ prefix, link, code, names, strings, size = 'medium' }: { prefix: string; link: string; code: string; names: { text: string; rtl?: boolean }[]; strings: QrLabelStrings; size?: keyof typeof ZOOM }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setFailed(false); } catch { setFailed(true); }
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setCopied(false); setFailed(false); } }}>
      <Tip text={strings.hint}>
        <Dialog.Trigger asChild>
          <button type="button" className="btn px-2" data-testid={`${prefix}-open`} aria-label={strings.hint}><QrIcon size={16} /></button>
        </Dialog.Trigger>
      </Tip>
      <Dialog.Portal>
        <Dialog.Overlay data-qr-overlay="" className="fixed inset-0 z-[80] bg-scrim/60" />
        <Dialog.Content data-testid={`${prefix}-dialog`} aria-describedby={undefined} className="card fixed inset-x-0 top-[6vh] z-[80] mx-auto max-h-[88vh] w-[min(640px,94vw)] space-y-3 overflow-auto p-5">
          <div className="flex items-start gap-2">
            <Dialog.Title className="flex-1 text-lg font-bold">{strings.title}</Dialog.Title>
            <Tip text={t('siteqr.close')}><Dialog.Close asChild><button type="button" className="btn px-2" aria-label={t('siteqr.close')} data-testid={`${prefix}-close`}><X size={16} /></button></Dialog.Close></Tip>
          </div>
          <p className="text-sm text-mute">{strings.note}</p>
          <div data-qr-sheet="" data-testid={`${prefix}-sheet`} className="flex flex-wrap items-center justify-center gap-6 rounded-md border border-line bg-white p-5 text-black">
            <div style={{ zoom: ZOOM[size] }}><QrCode value={link} label={strings.qrLabel} /></div>
            <div className="min-w-0 max-w-[22rem] space-y-1">
              <div className="mono text-3xl font-bold" dir="ltr" data-testid={`${prefix}-code`}>{code}</div>
              {names.filter((n) => n.text).map((n, i) => (n.rtl ? <div key={i} className="text-xl" dir="rtl" lang="ar"><bdi>{n.text}</bdi></div> : <div key={i} className="text-xl font-semibold"><bdi>{n.text}</bdi></div>))}
              <div className="pt-2 text-sm">{strings.scan}</div>
              <div className="break-all text-xs" dir="ltr" data-testid={`${prefix}-url`}>{link}</div>
            </div>
          </div>
          {failed && <p role="alert" className="text-sm text-lateInk">{t('siteqr.copy_failed')}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Tip text={t('qrlabel.copy_hint')}><button type="button" className="btn" data-testid={`${prefix}-copy`} onClick={() => void copy()}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? t('siteqr.copied') : t('siteqr.copy')}</button></Tip>
            <Tip text={t('siteqr.print_hint')}><button type="button" className="btn btn-accent" data-testid={`${prefix}-print`} onClick={() => window.print()}><Printer size={16} />{t('siteqr.print')}</button></Tip>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
