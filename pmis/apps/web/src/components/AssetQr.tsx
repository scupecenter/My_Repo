import * as Dialog from '@radix-ui/react-dialog';
import { Check, Copy, Printer, QrCode as QrIcon, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QrCode } from '@/components/TwoFactor';
import { Tip } from '@/components/Tip';

/** N-128 (migration 2450, contract 0.15.2450): one printable asset label: a QR of the address, the code and the names in both languages. */
export interface AssetLabel { code: string; name: string; nameAr?: string | null; url: string }

/** The addresses a label carries. A signed-out phone is sent to sign-in first and comes back (?next=), exactly like the site QR. */
export const assetLabelLinks = {
  item: (code: string, origin = window.location.origin) => `${origin}/warehouse?tab=items&q=${encodeURIComponent(code)}`,
  serial: (serial: string, origin = window.location.origin) => `${origin}/warehouse/scan/${encodeURIComponent(serial)}`,
  record: (registerKey: string, id: string, origin = window.location.origin) => `${origin}/registers/${registerKey}/records/${id}`,
};

/** One label, on screen and on paper. Nothing is stored or sent: the code is drawn in the browser and the address is an ordinary page. */
export function AssetQrSheet({ label, showUrl = true }: { label: AssetLabel; showUrl?: boolean }) {
  const { t } = useTranslation();
  return (
    <div data-asset-label="" className="flex items-center justify-center gap-4 rounded-md border border-line bg-white p-4 text-black">
      <QrCode value={label.url} label={t('assetqr.qr_label', { code: label.code })} />
      <div className="min-w-0 max-w-[22rem] space-y-1">
        <div className="mono text-2xl font-bold" dir="ltr" data-testid="asset-qr-code">{label.code}</div>
        <div className="text-lg font-semibold"><bdi>{label.name}</bdi></div>
        {label.nameAr && <div className="text-lg" dir="rtl" lang="ar"><bdi>{label.nameAr}</bdi></div>}
        <div className="pt-1 text-sm">{t('assetqr.scan')}</div>
        {showUrl && <div className="break-all text-xs" dir="ltr" data-testid="asset-qr-url">{label.url}</div>}
      </div>
    </div>
  );
}

/**
 * A QR label for one asset (an item, a serial or an equipment record): one icon button opens a sheet with the code, ready to print
 * and stick on the equipment or the box. The same rights rule as the site QR: scanning opens the ordinary page, no new door.
 */
export function AssetQrButton({ label, testId = 'asset-qr' }: { label: AssetLabel; testId?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(label.url); setCopied(true); setFailed(false); } catch { setFailed(true); }
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setCopied(false); setFailed(false); } }}>
      <Tip text={t('assetqr.button_hint')}>
        <Dialog.Trigger asChild>
          <button type="button" className="btn px-2" data-testid={`${testId}-open`} aria-label={t('assetqr.button_hint')}><QrIcon size={16} /></button>
        </Dialog.Trigger>
      </Tip>
      <Dialog.Portal>
        <Dialog.Overlay data-qr-overlay="" className="fixed inset-0 z-[80] bg-scrim/60" />
        <Dialog.Content data-testid="asset-qr-dialog" aria-describedby={undefined} className="card fixed inset-x-0 top-[6vh] z-[80] mx-auto w-[min(640px,94vw)] space-y-3 p-5">
          <div className="flex items-start gap-2">
            <Dialog.Title className="flex-1 text-lg font-bold">{t('assetqr.title', { code: label.code })}</Dialog.Title>
            <Tip text={t('assetqr.close')}><Dialog.Close asChild><button type="button" className="btn px-2" aria-label={t('assetqr.close')} data-testid="asset-qr-close"><X size={16} /></button></Dialog.Close></Tip>
          </div>
          <p className="text-sm text-mute">{t('assetqr.note')}</p>
          <div data-asset-labels="" data-testid="asset-qr-sheet">
            <AssetQrSheet label={label} />
          </div>
          {failed && <p role="alert" className="text-sm text-lateInk">{t('assetqr.copy_failed')}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Tip text={t('assetqr.copy_hint')}><button type="button" className="btn" data-testid="asset-qr-copy" onClick={() => void copy()}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? t('assetqr.copied') : t('assetqr.copy')}</button></Tip>
            <Tip text={t('assetqr.print_hint')}><button type="button" className="btn btn-accent" data-testid="asset-qr-print" onClick={() => window.print()}><Printer size={16} />{t('assetqr.print')}</button></Tip>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export type LabelSize = 'large' | 'medium' | 'small';
const SIZES: Record<LabelSize, { w: number; h: number; qr: number; code: string }> = {
  large: { w: 70, h: 35, qr: 120, code: 'text-xl' },
  medium: { w: 50, h: 30, qr: 88, code: 'text-base' },
  small: { w: 38, h: 22, qr: 64, code: 'text-xs' },
};

/**
 * Print many labels on one sheet: the filtered items, the serials of a counting round or a picked set of records.
 * Size presets match the common label stickers; the grid repeats to fill the page. Preview is what prints.
 */
export function AssetLabelsPrintDialog({ labels, open, onClose, testId = 'asset-labels' }: { labels: AssetLabel[]; open: boolean; onClose: () => void; testId?: string }) {
  const { t } = useTranslation();
  const [size, setSize] = useState<LabelSize>('medium');
  const [showUrl, setShowUrl] = useState(false);
  const sz = SIZES[size];
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay data-qr-overlay="" className="fixed inset-0 z-[80] bg-scrim/60" />
        <Dialog.Content data-testid={`${testId}-dialog`} aria-describedby={undefined} className="card fixed inset-x-0 top-[4vh] z-[80] mx-auto flex max-h-[88vh] w-[min(860px,96vw)] flex-col gap-3 p-5">
          <div className="flex items-start gap-2">
            <Dialog.Title className="flex-1 text-lg font-bold">{t('assetqr.sheet_title', { count: labels.length })}</Dialog.Title>
            <Tip text={t('assetqr.close')}><Dialog.Close asChild><button type="button" className="btn px-2" aria-label={t('assetqr.close')} data-testid={`${testId}-close`}><X size={16} /></button></Dialog.Close></Tip>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {(['large', 'medium', 'small'] as const).map((k) => (
              <label key={k} className="flex items-center gap-1">
                <input type="radio" name={`${testId}-size`} data-testid={`${testId}-size-${k}`} checked={size === k} onChange={() => setSize(k)} />
                {t(`assetqr.size_${k}`)}
              </label>
            ))}
            <label className="flex items-center gap-1">
              <input type="checkbox" data-testid={`${testId}-show-url`} checked={showUrl} onChange={(e) => setShowUrl(e.target.checked)} />
              {t('assetqr.show_url')}
            </label>
          </div>
          <div className="min-h-0 flex-1 overflow-auto rounded-md border border-line bg-white p-3" data-asset-labels="" data-testid={`${testId}-grid`}>
            <div className="flex flex-wrap gap-2">
              {labels.map((l) => (
                <div key={`${l.code}|${l.url}`} data-asset-label="" className="flex items-center gap-2 overflow-hidden rounded border border-line bg-white p-2 text-black" style={{ width: `${sz.w}mm`, minHeight: `${sz.h}mm` }}>
                  <span className="shrink-0 [&_svg]:block" style={{ width: sz.qr, height: sz.qr }}><QrCode value={l.url} label={t('assetqr.qr_label', { code: l.code })} /></span>
                  <span className="min-w-0">
                    <span className={`mono block truncate font-bold ${sz.code}`} dir="ltr">{l.code}</span>
                    <span className={`block truncate ${sz.code}`}><bdi>{l.name}</bdi></span>
                    {l.nameAr && <span className={`block truncate ${sz.code}`} dir="rtl" lang="ar"><bdi>{l.nameAr}</bdi></span>}
                    {showUrl && <span className="block break-all text-[10px]" dir="ltr">{l.url}</span>}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-mute" data-testid={`${testId}-count`}>{t('assetqr.sheet_note', { count: labels.length })}</p>
            <Tip text={t('assetqr.print_hint')}><button type="button" className="btn btn-accent" data-testid={`${testId}-print`} onClick={() => window.print()} disabled={!labels.length}><Printer size={16} />{t('assetqr.print')}</button></Tip>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
