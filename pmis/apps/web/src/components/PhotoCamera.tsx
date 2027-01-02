import { Camera, Circle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { tagDevice, type DeviceFix } from '@/lib/deviceFix';

/**
 * N-132: the in-app photo camera. A viewfinder on getUserMedia (rear camera, like RecordVideo), a shutter that draws the frame on a canvas and
 * returns a JPEG File, and the phone's position with its accuracy, read when the dialog opens and again at the shutter. The fix is attached to
 * the file (lib/deviceFix) so the upload sends it. A phone with no camera access, or a refused permission, gets a plain message; nothing is
 * uploaded that the person did not take and confirm.
 */
export function PhotoCamera({ onFile, testid, label }: { onFile: (f: File) => void; testid: string; label?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState(false);
  const [done, setDone] = useState<{ url: string; file: File } | null>(null);
  const [acc, setAcc] = useState<number | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fixRef = useRef<{ lat: number; lon: number; acc: number } | null>(null);
  const watchRef = useRef<number | null>(null);

  const stopAll = () => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (watchRef.current != null && navigator.geolocation) navigator.geolocation.clearWatch(watchRef.current);
    watchRef.current = null;
  };
  useEffect(() => stopAll, []);

  const begin = async () => {
    setErr(false); setDone(null); fixRef.current = null; setAcc(null);
    if (!navigator.mediaDevices?.getUserMedia) { setErr(true); setOpen(true); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      streamRef.current = stream;
      setOpen(true);
      requestAnimationFrame(() => { if (videoRef.current) { videoRef.current.srcObject = stream; void videoRef.current.play().catch((err) => { console.warn('PhotoCamera.tsx: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; }); } });
      if (navigator.geolocation) {
        watchRef.current = navigator.geolocation.watchPosition(
          (p) => { fixRef.current = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }; setAcc(Math.round(p.coords.accuracy)); },
          () => undefined, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
      }
    } catch { setErr(true); setOpen(true); }
  };
  const shoot = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d')?.drawImage(v, 0, 0);
    const at = new Date().toISOString();
    const fix = fixRef.current;
    c.toBlob((b) => {
      if (!b) return;
      const d: DeviceFix = { lat: fix?.lat ?? null, lon: fix?.lon ?? null, accuracy_m: fix ? Math.round(fix.acc) : null, captured_at: at };
      const f = tagDevice(new File([b], `photo-${at.replace(/[:.]/g, '-')}.jpg`, { type: 'image/jpeg' }), d);
      setDone({ url: URL.createObjectURL(f), file: f });
      stopAll();
    }, 'image/jpeg', 0.92);
  };
  const close = () => { stopAll(); if (done) URL.revokeObjectURL(done.url); setDone(null); setOpen(false); setErr(false); };
  return (
    <>
      <button type="button" className="btn text-sm" data-testid={testid} onClick={() => void begin()}><Camera size={14} />{label ?? t('docs.camera')}</button>
      {open && (
        <div className="motion-panel card fixed inset-x-0 top-[4vh] z-[70] mx-auto max-h-[92vh] w-[min(640px,96vw)] space-y-3 overflow-y-auto p-4" role="dialog" aria-modal="true" data-testid={`${testid}-dialog`}>
          <b>{t('photoCam.title')}</b>
          {err && <p role="alert" className="text-sm text-lateInk" data-testid={`${testid}-error`}>{t('photoCam.unsupported')}</p>}
          {!err && !done && <video ref={videoRef} className="w-full rounded border border-line" muted playsInline data-testid={`${testid}-live`} />}
          {done && <img src={done.url} alt={t('photoCam.preview')} className="w-full rounded border border-line" data-testid={`${testid}-preview`} />}
          {!err && <p className="text-xs text-mute" data-testid={`${testid}-gps`}>{acc == null ? t('photoCam.no_fix') : t('photoCam.fix', { m: acc })}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn" data-testid={`${testid}-cancel`} onClick={close}>{t('common.cancel')}</button>
            {done && <button type="button" className="btn" data-testid={`${testid}-retake`} onClick={() => { URL.revokeObjectURL(done.url); void begin(); }}>{t('photoCam.retake')}</button>}
            {!err && !done && <button type="button" className="btn btn-primary" data-testid={`${testid}-shoot`} onClick={shoot}><Circle size={14} />{t('photoCam.shoot')}</button>}
            {done && <button type="button" className="btn btn-primary" data-testid={`${testid}-use`} onClick={() => { onFile(done.file); close(); }}>{t('photoCam.use')}</button>}
          </div>
        </div>
      )}
    </>
  );
}
