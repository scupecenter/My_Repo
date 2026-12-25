import * as Dialog from '@radix-ui/react-dialog';
import { Printer, QrCode as QrIcon, RefreshCw, Ban, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ensureQrLabel, printQrLabels, revokeQrLabel, rotateQrLabel, useQrLabelsView, type QrEntityType, type QrLabel, type QrPrintFormat } from '@/api/qrLabels';
import { QrCode } from '@/components/TwoFactor';
import { Tip } from '@/components/Tip';

/**
 * One QR label button for any supported entity (999685). Hidden while QR labels are off or
 * the entity kind is not enabled. The label is ensured (auto-generated) on open, drawn with
 * the existing QrCode, and printed as a sheet, a PDF sheet or a thermal 58/80 label.
 * Rotate and revoke take effect immediately; the old code then opens nothing.
 */
export function QrLabelButton({ entityType, entityId, code, testIdSuffix }: { entityType: QrEntityType; entityId: string; code?: string; testIdSuffix?: string }) {
  const { t } = useTranslation();
  const view = useQrLabelsView();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState<QrLabel | null>(null);
  const [batch, setBatch] = useState<QrLabel[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!view.data?.enabled || !view.data.entities.includes(entityType)) return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch { setError(t('qr.error')); } finally { setBusy(false); }
  };
  const onOpen = (o: boolean) => {
    setOpen(o);
    if (o && !label) void run(async () => setLabel(await ensureQrLabel(entityType, entityId)));
  };
  const print = (format: QrPrintFormat) => void run(async () => {
    const r = await printQrLabels([{ entity_type: entityType, entity_id: entityId }], format);
    setBatch(r.items);
    window.setTimeout(() => window.print(), 50);
  });
  const shown = batch.length ? batch : label ? [label] : [];
  const url = (l: QrLabel) => `${window.location.origin}${l.scan_path ?? ''}`;

  return (
    <Dialog.Root open={open} onOpenChange={onOpen}>
      <Tip text={t('qr.button_hint')}>
        <Dialog.Trigger asChild>
          <button type="button" className="btn px-2" data-testid={testIdSuffix ? `qr-label-open-${testIdSuffix}` : "qr-label-open"} aria-label={t('qr.button_hint')}><QrIcon size={16} /></button>
        </Dialog.Trigger>
      </Tip>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-scrim/60" />
        <Dialog.Content data-testid="qr-label-dialog" aria-describedby={undefined} className="card fixed inset-x-0 top-[6vh] z-[80] mx-auto w-[min(640px,94vw)] space-y-3 p-5">
          <div className="flex items-start gap-2">
            <Dialog.Title className="flex-1 text-lg font-bold">{t('qr.title', { code: code ?? label?.code ?? '' })}</Dialog.Title>
            <Tip text={t('qr.close')}><Dialog.Close asChild><button type="button" className="btn px-2" aria-label={t('qr.close')} data-testid="qr-label-close"><X size={16} /></button></Dialog.Close></Tip>
          </div>
          <p className="text-sm text-mute">{t('qr.note')}</p>
          {error && <p role="alert" className="text-sm text-lateInk">{error}</p>}
          <div data-qr-sheet="" data-testid="qr-label-sheet" className="flex flex-wrap items-center justify-center gap-6 rounded-md border border-line bg-white p-5 text-black">
            {shown.map((l) => (
              <div key={l.id} className="space-y-1 text-center">
                <QrCode value={url(l)} label={t('qr.qr_label', { code: l.code })} />
                <div className="mono text-xl font-bold" dir="ltr">{l.code}</div>
                {l.include_name && l.name && <div className="text-base font-semibold"><bdi>{l.name}</bdi></div>}
                {l.include_name && l.name_ar && <div dir="rtl" lang="ar"><bdi>{l.name_ar}</bdi></div>}
                <div className="text-sm">{t('qr.scan')}</div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn" disabled={busy || !label} data-testid="qr-label-rotate"
              onClick={() => label && void run(async () => setLabel(await rotateQrLabel(label.id, t('qr.rotate_reason'))))}>
              <RefreshCw size={16} />{t('qr.rotate')}
            </button>
            <button type="button" className="btn" disabled={busy || !label} data-testid="qr-label-revoke"
              onClick={() => label && void run(async () => setLabel(await revokeQrLabel(label.id, t('qr.revoke_reason'))))}>
              <Ban size={16} />{t('qr.revoke')}
            </button>
            <button type="button" className="btn" disabled={busy} data-testid="qr-label-thermal" onClick={() => print('thermal_80')}>
              <Printer size={16} />{t('qr.print_thermal')}
            </button>
            <button type="button" className="btn btn-accent" disabled={busy} data-testid="qr-label-print" onClick={() => print('pdf')}>
              <Printer size={16} />{t('qr.print')}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
