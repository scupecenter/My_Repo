import { ScanLine, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tip } from './Tip';

/** The browser's own barcode reader (Chrome, Edge and Android browsers). No library, no upload: the camera frames are read on the device and never stored. */
type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (o?: { formats?: string[] }) => Detector;
const ctor = (): DetectorCtor | null => (typeof window !== 'undefined' ? ((window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector ?? null) : null);

/**
 * Scan a barcode, QR code or serial label with the phone or laptop camera and hand the text to the field next to it (`onScan`).
 * A hardware scanner needs nothing: it types into the field like a keyboard. Where the browser has no reader the button says so and the person types.
 */
export function ScanButton({ onScan, testId = 'scan', label, stayOpen = false }: { onScan: (value: string) => void; testId?: string; label?: string; stayOpen?: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const last = useRef<{ v: string; at: number }>({ v: '', at: 0 });
  useEffect(() => {
    if (!open) return;
    const C = ctor();
    if (!C) return;
    let stop = false; let stream: MediaStream | null = null; let timer = 0;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
        if (stop) { stream.getTracks().forEach((x) => x.stop()); return; }
        const v = video.current; if (!v) return;
        v.srcObject = stream; await v.play();
        const det = new C();
        const tick = async () => {
          if (stop) return;
          try {
            const hit = (await det.detect(v))[0]?.rawValue?.trim();
            if (hit) {
              if (stayOpen) {
                // N-128: counting scans one unit after another; the dialog stays open and the same code is not handed twice within 1.5s.
                const now = Date.now();
                if (hit !== last.current.v || now - last.current.at > 1500) { last.current = { v: hit, at: now }; onScan(hit.slice(0, 200)); }
              } else { onScan(hit.slice(0, 200)); setOpen(false); return; }
            }
          } catch { /* a frame that cannot be read is skipped */ }
          timer = window.setTimeout(() => void tick(), 250);
        };
        void tick();
      } catch { setMsg(t('scan.denied')); }
    })();
    return () => { stop = true; window.clearTimeout(timer); stream?.getTracks().forEach((x) => x.stop()); };
  }, [open, onScan, stayOpen, t]);
  const name = label ?? t('scan.button');
  return (
    <>
      <Tip text={t('scan.hint')}>
        <button type="button" className="btn" aria-label={name} data-testid={testId} onClick={() => { setMsg(ctor() ? null : t('scan.unsupported')); setOpen(true); }}><ScanLine size={16} aria-hidden />{name}</button>
      </Tip>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={name} data-testid={`${testId}-dialog`} className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4">
          <div className="card w-full max-w-md space-y-2 p-3">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{name}</h3>
              <Tip text={t('scan.close')}><button type="button" className="btn" aria-label={t('scan.close')} data-testid={`${testId}-close`} onClick={() => setOpen(false)}><X size={16} aria-hidden /></button></Tip>
            </div>
            {msg ? <p role="alert" className="text-sm text-lateInk" data-testid={`${testId}-msg`}>{msg}</p> : <video ref={video} muted playsInline className="w-full rounded" data-testid={`${testId}-video`} />}
            <p className="text-xs text-mute">{t('scan.keyboard')}</p>
          </div>
        </div>
      )}
    </>
  );
}
