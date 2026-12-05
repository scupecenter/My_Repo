import { AlertCircle, CheckCircle2, Lock, MinusCircle, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { showConfirmations } from '@/lib/confirmPrefs';

type Action = { label: string; onClick: () => void };
/** ok and err are the original tones. enabled (green), disabled (gray) and locked (yellow) are the Settings tones; err and locked always show. */
export type ToastKind = 'ok' | 'err' | 'enabled' | 'disabled' | 'locked';
type T = { id: number; text: string; kind: ToastKind; action?: Action; mergeKey?: string; count: number };
type Opts = {
  action?: Action; ms?: number;
  /** Toasts pushed with the same key while one is on screen merge into it: the text is `mergeText(count)` ("3 settings saved"). */
  mergeKey?: string; mergeText?: (count: number) => string;
};
/**
 * The standard notice of a finished operation: bottom corner (right in English, left in Arabic), a green check and the text, gone by itself after 4.5 s.
 * An error is red, stays until it is closed with its close button, and is never timed out unless `opts.ms` is given. `opts.action` adds one button
 * (for example Undo); `opts.ms` sets another time. Never more than three on screen. The per-user "Show confirmations" switch (Settings > Screens >
 * Interface) hides every tone except error and locked. Reduced motion shows the toast without the rise (the .motion-rise rule).
 */
type Push = (text: string, kind?: ToastKind, opts?: Opts) => void;
const Ctx = createContext<Push>(() => {});
export const useToast = () => useContext(Ctx);
export const MAX_TOASTS = 3;

const TONE: Record<ToastKind, string> = {
  ok: 'bg-doneBg text-doneInk', enabled: 'bg-doneBg text-doneInk', disabled: 'bg-card2 text-mute border border-line', locked: 'bg-waitBg text-waitInk', err: 'bg-lateBg text-lateInk',
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<T[]>([]);
  const { t } = useTranslation();
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  // A pending dismiss timer must not fire after unmount (tests tear down the DOM).
  useEffect(() => { const m = timers.current; return () => m.forEach(clearTimeout); }, []);
  const arm = useCallback((id: number, ms: number) => {
    const old = timers.current.get(id);
    if (old) clearTimeout(old);
    timers.current.set(id, setTimeout(() => { timers.current.delete(id); setItems((x) => x.filter((i) => i.id !== id)); }, ms));
  }, []);
  const push = useCallback<Push>((text, kind = 'ok', opts) => {
    if (kind !== 'err' && kind !== 'locked' && !showConfirmations()) return;
    const sticky = kind === 'err' && opts?.ms === undefined;
    const ms = opts?.ms ?? 4500;
    const key = opts?.mergeKey;
    let mergedId: number | null = null;
    setItems((x) => {
      const hit = key ? x.find((i) => i.mergeKey === key && i.kind === kind) : undefined;
      if (hit) {
        mergedId = hit.id;
        const count = hit.count + 1;
        return x.map((i) => (i.id === hit.id ? { ...i, count, text: opts?.mergeText ? opts.mergeText(count) : i.text } : i));
      }
      const id = Date.now() + Math.random();
      mergedId = id;
      const next = [...x, { id, text, kind, action: opts?.action, mergeKey: key, count: 1 }];
      return next.slice(-MAX_TOASTS);
    });
    if (!sticky && mergedId !== null) arm(mergedId, ms);
  }, [arm]);
  const dismiss = useCallback((id: number) => setItems((x) => x.filter((i) => i.id !== id)), []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div role="status" aria-live="polite" className="fixed bottom-4 end-4 z-[60] flex flex-col gap-2 max-md:[[data-tabbar]_&]:bottom-20">
        {items.map((i) => (
          <div key={i.id} data-testid="toast" data-kind={i.kind} className={`motion-rise card flex items-center gap-2 px-4 py-2 text-sm font-semibold ${TONE[i.kind]}`}>
            {i.kind === 'err' ? <AlertCircle size={16} aria-hidden className="shrink-0" /> : i.kind === 'locked' ? <Lock size={16} aria-hidden className="shrink-0" data-testid="toast-lock" /> : i.kind === 'disabled' ? <MinusCircle size={16} aria-hidden className="shrink-0" data-testid="toast-off" /> : <CheckCircle2 size={16} aria-hidden className="shrink-0" data-testid="toast-check" />}
            <span>{i.text || t('toast.done')}</span>
            {i.action && <button type="button" className="btn ms-2 px-2 py-0.5 text-xs" data-testid="toast-action" onClick={() => { i.action?.onClick(); dismiss(i.id); }}>{i.action.label}</button>}
            {(i.kind === 'err' || i.kind === 'locked') && <button type="button" className="ms-1 rounded p-0.5 hover:bg-hover" data-testid="toast-close" aria-label={t('toast.close')} title={t('toast.close')} onClick={() => dismiss(i.id)}><X size={14} aria-hidden /></button>}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
