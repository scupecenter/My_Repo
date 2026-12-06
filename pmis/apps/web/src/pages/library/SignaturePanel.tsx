import { useRef, useState } from 'react';
import { PenLine } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ApiError } from '@/api/client';
import { useLibrarySignatures, useSignLibraryDocument } from '@/api/library';
import { useToast } from '@/components/Toast';

const errText = (e: ApiError | null | undefined) => (e ? (e.problem?.errors?.map((x) => x.message).join(' ') || e.problem?.detail || e.message) : '');

/**
 * FR-14: sign a generated document from the form itself, by drawing (finger or pen, so a field engineer signs from a phone) or by typing. The name, the role
 * and the time are recorded with the signature and audited by the server. Nothing here decides who may approve; the server uses the Library's own right.
 */
export function SignaturePanel({ docId, voided }: { docId: string; voided: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useLibrarySignatures(docId);
  const sign = useSignLibraryDocument(docId);
  const [method, setMethod] = useState<'draw' | 'type'>('draw');
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [drawn, setDrawn] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const down = useRef(false);

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / (r.width || 1)) * e.currentTarget.width, y: ((e.clientY - r.top) / (r.height || 1)) * e.currentTarget.height };
  };
  const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget.getContext('2d'); if (!c) return;
    down.current = true; e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = pos(e); c.lineWidth = 3; c.lineCap = 'round'; c.strokeStyle = '#111'; c.beginPath(); c.moveTo(p.x, p.y);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!down.current) return;
    const c = e.currentTarget.getContext('2d'); if (!c) return;
    const p = pos(e); c.lineTo(p.x, p.y); c.stroke(); setDrawn(true);
  };
  const clear = () => { const el = canvas.current; el?.getContext('2d')?.clearRect(0, 0, el.width, el.height); setDrawn(false); };

  const ready = !voided && name.trim() !== '' && role.trim() !== '' && (method === 'type' || drawn);
  const submit = () => {
    const image = method === 'draw' ? canvas.current?.toDataURL('image/png') ?? null : null;
    sign.mutate({ method, name: name.trim(), role: role.trim(), ...(image ? { image } : {}) }, {
      onSuccess: () => { toast(t('lib.sign.done')); clear(); },
      onError: (e) => toast(errText(e), 'err'),
    });
  };

  return (
    <section className="space-y-2 border-t pt-3" data-testid="lib-sign-panel" aria-label={t('lib.sign.title')}>
      <h3 className="flex items-center gap-2 text-sm font-semibold"><PenLine size={14} />{t('lib.sign.title')}</h3>
      <ul className="space-y-1" data-testid="lib-sign-list">
        {(list.data?.signatures ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="lib-sign-row">
            {s.image ? <img src={s.image} alt={t('lib.sign.image_alt', { name: s.signer_name })} className="h-10 rounded border bg-white" /> : <span className="italic">{s.signer_name}</span>}
            <b>{s.signer_name}</b><span className="text-mute">{s.role_label}</span><span className="text-mute mono">{new Date(s.signed_at).toLocaleString()}</span>
          </li>
        ))}
        {list.data && list.data.signatures.length === 0 && <li className="text-sm text-mute" data-testid="lib-sign-empty">{t('lib.sign.none')}</li>}
      </ul>
      {!voided && (
        <div className="space-y-2">
          <div className="flex gap-2" role="group" aria-label={t('lib.sign.method')}>
            <button type="button" className={`btn ${method === 'draw' ? 'btn-primary' : ''}`} data-testid="lib-sign-draw" aria-pressed={method === 'draw'} onClick={() => setMethod('draw')}>{t('lib.sign.draw')}</button>
            <button type="button" className={`btn ${method === 'type' ? 'btn-primary' : ''}`} data-testid="lib-sign-type" aria-pressed={method === 'type'} onClick={() => setMethod('type')}>{t('lib.sign.type')}</button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-sm font-semibold">{t('lib.sign.name')}<input className="input mt-1 w-full" data-testid="lib-sign-name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="block text-sm font-semibold">{t('lib.sign.role')}<input className="input mt-1 w-full" data-testid="lib-sign-role" maxLength={120} value={role} onChange={(e) => setRole(e.target.value)} /></label>
          </div>
          {method === 'draw' && (
            <div>
              <canvas ref={canvas} width={600} height={160} className="w-full max-w-md touch-none rounded border bg-white" data-testid="lib-sign-canvas" aria-label={t('lib.sign.canvas')}
                onPointerDown={start} onPointerMove={move} onPointerUp={() => { down.current = false; }} onPointerLeave={() => { down.current = false; }} />
              <button type="button" className="btn mt-1" data-testid="lib-sign-clear" onClick={clear}>{t('lib.sign.clear')}</button>
            </div>
          )}
          <button type="button" className="btn btn-primary" data-testid="lib-sign-submit" disabled={!ready || sign.isPending} onClick={submit}>{t('lib.sign.submit')}</button>
        </div>
      )}
    </section>
  );
}
