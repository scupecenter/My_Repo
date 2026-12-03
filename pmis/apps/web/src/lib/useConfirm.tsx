import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useUiFeatures } from '@/api/uiFeatures';
import { ConfirmDialog } from '@/components/ConfirmDialog';

/** The areas of ui.features.confirm_delete (migration 4072): which confirmations the organization switched on. */
export type ConfirmScope = 'registers' | 'plans' | 'personal' | 'field' | 'lists' | 'documents';

export type ConfirmRequest = {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  scope: ConfirmScope;
  highRisk?: boolean;
  testid?: string;
};

/**
 * DAY1-13: ask before a delete or a cancel of something important. `ask` resolves true when the action may run: immediately
 * when the organization switched the confirmation off (master switch or this area), otherwise after OK in the shared
 * ConfirmDialog; Cancel (or closing the dialog) resolves false. The countdown of the setting applies to highRisk requests.
 * One pending ask at a time per hook instance; a second ask while one is open resolves false.
 */
export function useConfirm(): { ask: (r: ConfirmRequest) => Promise<boolean>; element: ReactNode } {
  const features = useUiFeatures();
  const [req, setReq] = useState<ConfirmRequest | null>(null);
  const answer = useRef<(ok: boolean) => void>(() => {});
  const ask = useCallback((r: ConfirmRequest) => {
    const c = features.confirm_delete;
    if (!c?.enabled || !c[r.scope]) return Promise.resolve(true);
    if (req) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      answer.current = resolve;
      setReq(r);
    });
  }, [features, req]);
  const done = (ok: boolean) => { answer.current(ok); setReq(null); };
  const element = req ? (
    <ConfirmDialog open title={req.title} confirmLabel={req.confirmLabel} highRisk={req.highRisk} seconds={features.confirm_delete?.countdown_seconds ?? 0}
      onConfirm={() => done(true)} onCancel={() => done(false)} testid={req.testid}>{req.body}</ConfirmDialog>
  ) : null;
  return { ask, element };
}
